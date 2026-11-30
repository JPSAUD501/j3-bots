// SPDX-License-Identifier: AGPL-3.0-or-later
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { NoSuchElementError } from "effect/Cause";
import type { WebContents } from "electron";

// A file fetched as the tab's own page would fetch it: through the page's
// main frame, by its debugger (`Network.loadNetworkResource`), with the
// page's cookies and cache. Not by the session's `fetch`: in a partition
// with extensions loaded, Electron 44's `session.fetch` can fail every
// request with `net::ERR_FAILED` (electron/electron#54685, verified on
// Electron 44.10.1 once an extension is loaded into a session with no page
// open), where the frame's own load still answers, before and after an
// extension loads, unloads and loads again (verified on the same build).

const FrameTree = Schema.Struct({
  frameTree: Schema.Struct({ frame: Schema.Struct({ id: Schema.String }) }),
});
const Loaded = Schema.Struct({
  resource: Schema.Struct({
    success: Schema.Boolean,
    httpStatusCode: Schema.optional(Schema.Finite),
    stream: Schema.optional(Schema.String),
    headers: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  }),
});
const Chunk = Schema.Struct({
  data: Schema.String,
  base64Encoded: Schema.optional(Schema.Boolean),
  eof: Schema.Boolean,
});
const decodeFrameTree = Schema.decodeUnknownOption(FrameTree);
const decodeLoaded = Schema.decodeUnknownOption(Loaded);
const decodeChunk = Schema.decodeUnknownOption(Chunk);

/** What a fetch through the page answered: its type, as the server named it, and its body. */
export interface PageFetched {
  readonly status: number;
  readonly type: string;
  readonly bytes: Uint8Array;
}

/** A header's value, whatever case its name came in. */
const headerOf = (headers: Readonly<Record<string, unknown>>, name: string) => {
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === name && typeof value === "string") return value;
  }
  return undefined;
};

/** A command to the page's debugger, its answer decoded by `decode`; none when it fails or answers otherwise. */
const send = <A>(
  contents: WebContents,
  method: string,
  params: object,
  decode: (answer: unknown) => Option.Option<A>,
) =>
  Effect.tryPromise({
    try: (): Promise<unknown> => contents.debugger.sendCommand(method, params),
    catch: () => new NoSuchElementError(),
  }).pipe(Effect.flatMap((answer) => Effect.fromOption(decode(answer))));

const close = (contents: WebContents, stream: string) =>
  Effect.promise(() =>
    contents.debugger.sendCommand("IO.close", { handle: stream }).catch(() => undefined),
  );

/** The body read from `stream`, or none once it passes `most` bytes. */
const readStream = (contents: WebContents, stream: string, most: number) =>
  Effect.gen(function* () {
    const chunks: Array<Uint8Array> = [];
    let length = 0;
    for (;;) {
      const chunk = yield* send(contents, "IO.read", { handle: stream }, decodeChunk);
      const bytes = Buffer.from(chunk.data, chunk.base64Encoded === true ? "base64" : "utf8");
      length += bytes.length;
      if (length > most) return yield* new NoSuchElementError();
      chunks.push(bytes);
      if (chunk.eof) break;
    }
    const whole = new Uint8Array(length);
    let at = 0;
    for (const chunk of chunks) {
      whole.set(chunk, at);
      at += chunk.length;
    }
    return whole;
  }).pipe(Effect.ensuring(close(contents, stream)));

/**
 * `url` as the page in `contents` fetches it, signed in as it is; none
 * when it could not be had, its body passes `most` bytes, or it took longer
 * than `within`.
 */
export const fetchThroughPage = (
  contents: WebContents,
  url: string,
  most: number,
  within: Duration.Input,
): Effect.Effect<Option.Option<PageFetched>> =>
  Effect.gen(function* () {
    if (contents.isDestroyed() || !contents.debugger.isAttached())
      return yield* new NoSuchElementError();
    const tree = yield* send(contents, "Page.getFrameTree", {}, decodeFrameTree);
    const { resource } = yield* send(
      contents,
      "Network.loadNetworkResource",
      {
        frameId: tree.frameTree.frame.id,
        url,
        options: { disableCache: false, includeCredentials: true },
      },
      decodeLoaded,
    );
    const { stream } = resource;
    if (!resource.success || stream === undefined) return yield* new NoSuchElementError();
    const headers = resource.headers ?? {};
    if (Number(headerOf(headers, "content-length") ?? "0") > most) {
      yield* close(contents, stream);
      return yield* new NoSuchElementError();
    }
    const bytes = yield* readStream(contents, stream, most);
    return {
      status: resource.httpStatusCode ?? 0,
      type: headerOf(headers, "content-type")?.split(";")[0]?.trim().toLowerCase() ?? "",
      bytes,
    } satisfies PageFetched;
  }).pipe(Effect.timeoutOption(within), Effect.orElseSucceed(Option.none));
