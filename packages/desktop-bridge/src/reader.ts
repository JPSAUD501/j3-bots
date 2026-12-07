// SPDX-License-Identifier: AGPL-3.0-or-later
import { BrowserTabRef, NonNegativeInt } from "@j3-bots/contracts";
import * as Schema from "effect/Schema";

// Reader mode's controls, in the browser's side panel: how the article
// looks, and reading it aloud. The window's page sends the look, asks for
// the article's sentences and marks the one being read, on channels of their
// own, so only the controls, which a window loads the first time they show,
// carry these schemas.

/** The article's typeface. */
export const ReaderFont = Schema.Literals(["serif", "sans"]);
export type ReaderFont = typeof ReaderFont.Type;

/** The space between lines, or between letters. */
export const ReaderSpacing = Schema.Literals(["standard", "loose", "veryLoose"]);
export type ReaderSpacing = typeof ReaderSpacing.Type;

/** The article's colors: the system's light or dark, or one of its own. */
export const ReaderTheme = Schema.Literals(["default", "light", "dark", "sepia"]);
export type ReaderTheme = typeof ReaderTheme.Type;

/** The article's text sizes, in CSS pixels, smallest first. */
export const READER_SIZES = [15, 17, 19, 21, 24, 28, 32] as const;

/** How the article looks: the same in every tab, as the person last set it. */
export const ReaderLook = Schema.Struct({
  font: ReaderFont,
  /** Which of `READER_SIZES`. */
  size: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: READER_SIZES.length - 1 })),
  lines: ReaderSpacing,
  letters: ReaderSpacing,
  theme: ReaderTheme,
});
export type ReaderLook = typeof ReaderLook.Type;

/** The look an article has until the person changes it. */
export const DEFAULT_READER_LOOK: ReaderLook = {
  font: "serif",
  size: 2,
  lines: "standard",
  letters: "standard",
  theme: "default",
};

/** The most sentences read aloud of one article. */
export const MAX_READER_SENTENCES = 5000;

/**
 * The article's text as it is read aloud: its sentences, in order, the title
 * first, and its language (`""` when the page does not say).
 */
export const ReaderText = Schema.Struct({
  lang: Schema.String.check(Schema.isMaxLength(64)),
  sentences: Schema.Array(Schema.String.check(Schema.isMaxLength(10_000))).check(
    Schema.isMaxLength(MAX_READER_SENTENCES),
  ),
});
export type ReaderText = typeof ReaderText.Type;

/** The window's page asks for the article of `tab`'s page, as it shows. */
export const ReaderTextRequest = Schema.Struct({ tab: BrowserTabRef });
export type ReaderTextRequest = typeof ReaderTextRequest.Type;

/** The article's text; `null` with no article shown. */
export const ReaderTextAnswer = Schema.NullOr(ReaderText);

/**
 * What is being read aloud of `tab`'s article: a sentence, and the word in it
 * from `start` to `end`, characters into the sentence, where the voice says
 * which; `null` once nothing is.
 */
export const ReaderMark = Schema.Struct({
  tab: BrowserTabRef,
  at: Schema.NullOr(
    Schema.Struct({
      sentence: NonNegativeInt,
      word: Schema.NullOr(Schema.Struct({ start: NonNegativeInt, end: NonNegativeInt })),
    }),
  ),
});
export type ReaderMark = typeof ReaderMark.Type;
