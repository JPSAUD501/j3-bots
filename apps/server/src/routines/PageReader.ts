// SPDX-License-Identifier: AGPL-3.0-or-later
import { UrlRefused } from "@j3-bots/connectors";
import { DEFAULT_GUARD, makeGuardedFetch, type UrlPolicy } from "@j3-bots/connectors/guard";
import type { BrowserCookie, PageVia } from "@j3-bots/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import packageJson from "../../package.json" with { type: "json" };
import { Browser } from "../browser/Browser.ts";
import { cookieSetBy, sameCookie } from "../browser/signins/sent.ts";
import { SignIns } from "../browser/signins/SignIns.ts";
import { htmlLines, jsonLines, type PageLines, renderedLines } from "./pageText.ts";

// How a page watch reads its page (decision 0127): one request from the
// server, with the operator's sign-ins from the jar, or a page of its own in
// the server's browser. What it reads is judged by `pageText`.

/** What one read of a watch's page came to. */
export type PageRead =
  /** The page, as its lines; `markup` is the start of what it sent, where a challenge says what it is. */
  | {
      readonly _tag: "page";
      readonly finalUrl: string;
      readonly page: PageLines;
      readonly markup: string;
    }
  /** It answered with a status that is no page: `retryAfterMs` is how long it asked to be left. */
  | { readonly _tag: "status"; readonly status: number; readonly retryAfterMs: number | null }
  /** It could not be reached, or did not answer in time. */
  | { readonly _tag: "unreachable" }
  /** The server does not read this address, or one it was sent to: its own machine, for one. */
  | { readonly _tag: "refused" }
  /** It reads with the browser, and the server's cannot run. */
  | { readonly _tag: "no-browser" };

export class PageReader extends Context.Service<
  PageReader,
  { readonly read: (url: string, via: PageVia) => Effect.Effect<PageRead> }
>()("@j3-bots/server/routines/PageReader") {}

/**
 * Where a read may go: the internet and the operator's own network, never
 * this machine, as a connector's requests (docs/architecture/security.md).
 */
const POLICY: UrlPolicy = { loopback: "refuse", privateNetwork: "allow", redirects: "recheck" };

/** The most bytes of a page a read keeps; past it, the rest is not read. */
const MAX_PAGE_BYTES = 3 * 1024 * 1024;

/** How many redirects a read follows. */
const MAX_REDIRECTS = 5;

/** How long a read may take in all. */
const READ_TIMEOUT_MS = 30_000;

/** How much of a page's markup is kept, to tell a challenge from the page. */
const MARKUP_CHARACTERS = 65_536;

/** What a read says it is (decision 0112: J3 Bots' readers say what they are). */
const USER_AGENT = `J3Bots/${packageJson.version} (page watch)`;

/** Why a plain read ended before it had a page: `refused` when a redirect led where the server does not read. */
class ReadFailed extends Schema.TaggedError<ReadFailed>()("ReadFailed", {
  refused: Schema.Boolean,
}) {}

/** A redirect to an address the server does not read refuses the read; anything else is a page that could not be reached. */
const readFailed = (cause: unknown) => new ReadFailed({ refused: isRefused(cause) });
const isRefused = Schema.is(UrlRefused);

/** How long a `Retry-After` asks to wait, in milliseconds, as seconds or as a date. */
export const retryAfterMs = (value: string | null, nowMs: number): number | null => {
  if (value === null) return null;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed) * 1000;
  const at = Date.parse(trimmed);
  return Number.isNaN(at) ? null : Math.max(0, at - nowMs);
};

/** The text of `bytes`, in the charset `contentType` names, else UTF-8. */
const textOf = (bytes: Uint8Array, contentType: string): string => {
  const charset = /charset\s*=\s*"?([\w-]+)/i.exec(contentType)?.[1];
  try {
    return new TextDecoder(charset ?? "utf-8").decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
};

/** The first `MAX_PAGE_BYTES` of a response's body; the rest is not read. */
const bodyOf = async (response: Response): Promise<Uint8Array> => {
  const reader = response.body?.getReader();
  if (reader === undefined) return new Uint8Array();
  const chunks: Array<Uint8Array> = [];
  let size = 0;
  while (size < MAX_PAGE_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.byteLength;
  }
  await reader.cancel().catch(() => undefined);
  const out = new Uint8Array(Math.min(size, MAX_PAGE_BYTES));
  let at = 0;
  for (const chunk of chunks) {
    const part = chunk.subarray(0, out.length - at);
    out.set(part, at);
    at += part.length;
    if (at >= out.length) break;
  }
  return out;
};

/** A page's lines, as its type says it is to be read. */
const linesOf = (text: string, contentType: string): PageLines => {
  if (/json/i.test(contentType)) {
    const json = jsonLines(text);
    if (json !== undefined) return json;
  }
  return /text\/plain/i.test(contentType) ? renderedLines(text, false) : htmlLines(text);
};

/**
 * The cookies `response`, an answer from `url`, set, with those set earlier
 * in the read: each keeps the domain and path it was set for, so a later hop
 * gets it only where a browser would send it.
 */
const withCookiesSet = (
  set: ReadonlyArray<BrowserCookie>,
  response: Response,
  url: URL,
  nowSeconds: number,
): ReadonlyArray<BrowserCookie> =>
  response.headers.getSetCookie().reduce<ReadonlyArray<BrowserCookie>>((kept, line) => {
    const cookie = cookieSetBy(line, url, nowSeconds);
    return cookie === undefined
      ? kept
      : [...kept.filter((earlier) => !sameCookie(earlier, cookie)), cookie];
  }, set);

export const layer = Layer.effect(
  PageReader,
  Effect.gen(function* () {
    const browser = yield* Browser;
    const signIns = yield* SignIns;
    const fetch = yield* makeGuardedFetch(POLICY, {
      ...DEFAULT_GUARD,
      // Past what a read keeps, so a large page is cut, not refused.
      maxResponseBytes: MAX_PAGE_BYTES * 2,
      connectTimeoutMs: 10_000,
      answerTimeoutMs: 20_000,
    });

    /**
     * One `GET`, following redirects, each hop with the cookies a browser
     * sends to its address: the jar's, and those the chain set, each for the
     * site that set it. Nothing goes back into the jar.
     */
    const plain = Effect.fn("PageReader.plain")(
      function* (url: string) {
        let set: ReadonlyArray<BrowserCookie> = [];
        let target = new URL(url);
        for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
          const cookie = yield* signIns.cookieHeaderFor(target, set);
          const headers: Record<string, string> = {
            "user-agent": USER_AGENT,
            accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
          };
          if (cookie !== undefined) headers["cookie"] = cookie;
          const requested = target;
          const response = yield* Effect.tryPromise({
            try: (signal) => fetch(requested, { headers, signal }),
            catch: readFailed,
          });
          const location = response.headers.get("location");
          if (response.status >= 300 && response.status < 400 && location !== null) {
            set = withCookiesSet(
              set,
              response,
              requested,
              Math.floor((yield* Clock.currentTimeMillis) / 1000),
            );
            yield* Effect.promise(() => response.body?.cancel() ?? Promise.resolve());
            target = new URL(location, target);
            continue;
          }
          if (response.status < 200 || response.status >= 300) {
            yield* Effect.promise(() => response.body?.cancel() ?? Promise.resolve());
            return {
              _tag: "status",
              status: response.status,
              retryAfterMs: retryAfterMs(
                response.headers.get("retry-after"),
                yield* Clock.currentTimeMillis,
              ),
            } satisfies PageRead;
          }
          const contentType = response.headers.get("content-type") ?? "";
          const bytes = yield* Effect.tryPromise({
            try: () => bodyOf(response),
            catch: readFailed,
          });
          const text = textOf(bytes, contentType);
          return {
            _tag: "page",
            finalUrl: target.toString(),
            page: linesOf(text, contentType),
            markup: text.slice(0, MARKUP_CHARACTERS),
          } satisfies PageRead;
        }
        return { _tag: "unreachable" } satisfies PageRead;
      },
      Effect.timeoutOrElse({
        duration: READ_TIMEOUT_MS,
        orElse: () => Effect.succeed<PageRead>({ _tag: "unreachable" }),
      }),
      Effect.catchTag("ReadFailed", (failed) =>
        Effect.succeed<PageRead>(failed.refused ? { _tag: "refused" } : { _tag: "unreachable" }),
      ),
    );

    /** A page of its own in the server's browser. */
    const rendered = (url: string) =>
      browser.readPage(url).pipe(
        Effect.map((page): PageRead => {
          if (page.status !== null && (page.status < 200 || page.status >= 300)) {
            return { _tag: "status", status: page.status, retryAfterMs: null };
          }
          return {
            _tag: "page",
            finalUrl: page.finalUrl,
            page: renderedLines(page.text, page.password),
            markup: page.markup,
          };
        }),
        Effect.catchTags({
          ServerBrowserUnavailable: () => Effect.succeed<PageRead>({ _tag: "no-browser" }),
          BrowserHostError: () => Effect.succeed<PageRead>({ _tag: "unreachable" }),
        }),
      );

    return PageReader.of({
      read: Effect.fn("PageReader.read")((url: string, via: PageVia) =>
        via === "browser" ? rendered(url) : plain(url),
      ),
    });
  }),
);
