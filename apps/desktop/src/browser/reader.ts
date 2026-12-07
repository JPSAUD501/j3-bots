// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  READER_SIZES,
  type ReaderLook,
  ReaderMark,
  type ReaderSpacing,
  ReaderText,
} from "@j3-bots/desktop-bridge/reader";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { WebContents } from "electron";
import { ISOLATED_WORLD } from "./worlds.ts";

// Reader mode, from the main process (docs/architecture/browser.md, "Reader
// mode"): the page's side is `reader.page.ts`, built to `dist/reader.js`,
// which this runs once in a world of each page's own as it is first asked
// something, and then calls there.

const decodeBoolean = Schema.decodeUnknownOption(Schema.Boolean);
const decodeText = Schema.decodeUnknownOption(Schema.NullOr(ReaderText));

const FONTS: Record<ReaderLook["font"], string> = {
  serif: '"Iowan Old Style", "Charter", Georgia, "Times New Roman", serif',
  sans: 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", sans-serif',
};
const LINES: Record<ReaderSpacing, string> = { standard: "1.65", loose: "1.95", veryLoose: "2.3" };
const LETTERS: Record<ReaderSpacing, string> = {
  standard: "normal",
  loose: "0.03em",
  veryLoose: "0.07em",
};

/** How the article looks, as the CSS values the page's side sets. */
const CssLook = Schema.Struct({
  font: Schema.String,
  size: Schema.String,
  lines: Schema.String,
  letters: Schema.String,
  theme: Schema.String,
});
const lookJson = Schema.encodeSync(Schema.fromJsonString(CssLook));
const markJson = Schema.encodeSync(Schema.fromJsonString(ReaderMark.fields.at));

/** `look` as the CSS values the page's side sets. */
const cssOf = (look: ReaderLook): typeof CssLook.Type => ({
  font: FONTS[look.font],
  size: `${READER_SIZES[look.size] ?? READER_SIZES[2]}px`,
  lines: LINES[look.lines],
  letters: LETTERS[look.letters],
  theme: look.theme,
});

export interface PageReader {
  /** Whether the page of `contents` reads as an article; none when the page could not be asked. */
  readonly readable: (contents: WebContents) => Effect.Effect<Option.Option<boolean>>;
  /** Shows the article of the page of `contents` over it, as `look` says: false when it has none. */
  readonly show: (contents: WebContents, look: ReaderLook) => Effect.Effect<boolean>;
  readonly hide: (contents: WebContents) => Effect.Effect<void>;
  /** Sets how the article over the page of `contents` looks, when one shows. */
  readonly look: (contents: WebContents, look: ReaderLook) => Effect.Effect<void>;
  /** The sentences of the article over the page of `contents`; `null` with none shown. */
  readonly text: (contents: WebContents) => Effect.Effect<ReaderText | null>;
  /** Marks what of the article is being read aloud. */
  readonly mark: (contents: WebContents, at: ReaderMark["at"]) => Effect.Effect<void>;
}

/** The reader, with `script` the page's side of it: none where the app carries none. */
export const makePageReader = (script: Effect.Effect<string | null>): PageReader => {
  const run = (contents: WebContents, code: string) =>
    Effect.promise((): Promise<unknown> =>
      contents.isDestroyed()
        ? Promise.resolve(undefined)
        : contents
            .executeJavaScriptInIsolatedWorld(ISOLATED_WORLD.reader, [{ code }])
            .catch(() => undefined),
    );
  /**
   * Calls `method` of the page's reader, with `json` its argument, which is
   * run there first if the page has none yet. `json` is the app's own data,
   * encoded here: never a string of the page's.
   */
  const call = Effect.fn("PageReader.call")(function* (
    contents: WebContents,
    method: "readable" | "show" | "hide" | "look" | "text" | "mark",
    json = "",
  ) {
    const loaded = yield* run(contents, "globalThis.j3Reader !== undefined");
    if (loaded !== true) {
      const code = yield* script;
      if (code === null) return Option.none<unknown>();
      yield* run(contents, code);
    }
    return Option.some(yield* run(contents, `globalThis.j3Reader?.${method}(${json}) ?? null`));
  });
  const flag = (answer: Option.Option<unknown>) => Option.flatMap(answer, decodeBoolean);
  return {
    readable: (contents) => Effect.map(call(contents, "readable"), flag),
    show: (contents, look) =>
      // The look first, so the article shows as it should from its first frame.
      Effect.andThen(call(contents, "look", lookJson(cssOf(look))), call(contents, "show")).pipe(
        Effect.map((answer) => Option.getOrElse(flag(answer), () => false)),
      ),
    hide: (contents) => Effect.asVoid(call(contents, "hide")),
    look: (contents, look) => Effect.asVoid(call(contents, "look", lookJson(cssOf(look)))),
    text: (contents) =>
      Effect.map(call(contents, "text"), (answer) =>
        Option.getOrNull(Option.flatMap(answer, decodeText)),
      ),
    mark: (contents, at) => Effect.asVoid(call(contents, "mark", markJson(at))),
  };
};
