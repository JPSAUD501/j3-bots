// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { WebContents } from "electron";

// Reader mode, from the main process (docs/architecture/browser.md, "Reader
// mode"): the page's side is `reader.page.ts`, built to `dist/reader.js`,
// which this runs once in a world of each page's own as it is first asked
// something, and then calls there.

/** The page's world is 0, Electron's 999, the bots' pointers' 1710, the icons' 1711, the media's 1712. */
const READER_WORLD = 1_713;

const decodeBoolean = Schema.decodeUnknownOption(Schema.Boolean);

export interface PageReader {
  /** Whether the page of `contents` reads as an article; none when the page could not be asked. */
  readonly readable: (contents: WebContents) => Effect.Effect<Option.Option<boolean>>;
  /** Shows the article of the page of `contents` over it: false when it has none. */
  readonly show: (contents: WebContents) => Effect.Effect<boolean>;
  readonly hide: (contents: WebContents) => Effect.Effect<void>;
}

/** The reader, with `script` the page's side of it: none where the app carries none. */
export const makePageReader = (script: Effect.Effect<string | null>): PageReader => {
  const run = (contents: WebContents, code: string) =>
    Effect.promise((): Promise<unknown> =>
      contents.isDestroyed()
        ? Promise.resolve(undefined)
        : contents
            .executeJavaScriptInIsolatedWorld(READER_WORLD, [{ code }])
            .catch(() => undefined),
    );
  /** Calls `method` of the page's reader, which is run there first if the page has none yet. */
  const call = Effect.fn("PageReader.call")(function* (
    contents: WebContents,
    method: "readable" | "show" | "hide",
  ) {
    const loaded = yield* run(contents, "globalThis.j3Reader !== undefined");
    if (loaded !== true) {
      const code = yield* script;
      if (code === null) return Option.none<boolean>();
      yield* run(contents, code);
    }
    return decodeBoolean(yield* run(contents, `globalThis.j3Reader?.${method}() ?? null`));
  });
  return {
    readable: (contents) => call(contents, "readable"),
    show: (contents) =>
      Effect.map(
        call(contents, "show"),
        Option.getOrElse(() => false),
      ),
    hide: (contents) => Effect.asVoid(call(contents, "hide")),
  };
};
