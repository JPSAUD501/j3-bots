// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Language } from "@j3-bots/contracts";

// A release's notes, the one source of what it brings (decision 0124): the
// apps draw them as their What's new page, the release workflow writes them
// as the GitHub release's description, and the server's build writes their
// text into the bots' `j3-app` skill.
//
// Text is plain, in every language. A word between backticks is code, such
// as a command; nothing else is marked up.

/** A text written in every language J3 Bots has: a language missing does not type-check. */
export type InEveryLanguage = { readonly [L in Language]: string };

/** A stable release's number, as its tag names it without the `v`: `0.18.0`. */
export type ReleaseNumber = `${number}.${number}.${number}`;

/**
 * A picture or a short clip of a feature, a file in the release's media
 * folder, `docs/releases/media/v<x.y.z>/` (docs/operations/release-media.md
 * says how it is made and how large it may be). `width` and `height` are its
 * pixels, which hold its place while it loads. It is taken at twice the size
 * it shows at, so it is sharp on a dense screen: a page shows it at most half
 * as wide as its pixels.
 */
export type Media =
  | {
      readonly kind: "image";
      readonly file: `${string}.webp`;
      readonly width: number;
      readonly height: number;
      /** What it shows, for someone who cannot see it, and while it cannot load. */
      readonly alt: InEveryLanguage;
    }
  | {
      /** Muted, looping and without controls: it plays while in view, unless motion is reduced. */
      readonly kind: "video";
      readonly file: `${string}.webm`;
      /** Its first frame, shown before it plays, when it doesn't, and where clips don't play. */
      readonly poster: `${string}.webp`;
      readonly width: number;
      readonly height: number;
      readonly alt: InEveryLanguage;
    };

/** One thing the release lets people do, written for someone who isn't technical. */
export interface Feature {
  /** What you can now do, in a few words. */
  readonly title: InEveryLanguage;
  /** One or two short paragraphs on it. */
  readonly body: readonly [InEveryLanguage] | readonly [InEveryLanguage, InEveryLanguage];
  readonly media?: Media;
  /** Where to find it or turn it off, when the body doesn't already say. */
  readonly where?: InEveryLanguage;
  /** The pull requests that brought it, which the GitHub release links. */
  readonly pulls?: readonly [number, ...number[]];
}

/** The features of one part of J3 Bots: the browser, the bots, updates. */
export interface Area {
  readonly title: InEveryLanguage;
  readonly features: readonly [Feature, ...Feature[]];
}

/** A line of "Highlights": one short sentence, leading to the feature it is about. */
export interface Highlight {
  /** Up to 160 characters: the update prompt shows it before the release is installed. */
  readonly text: InEveryLanguage;
  readonly feature: Feature;
}

/** An item of a list in "Updating" or "Known limits", with items of its own. */
export interface Item {
  readonly text: InEveryLanguage;
  readonly items?: readonly [InEveryLanguage, ...InEveryLanguage[]];
}

/** A piece of "Updating" or "Known limits": a subheading, a paragraph or a list. */
export type Block =
  | { readonly heading: InEveryLanguage }
  | { readonly text: InEveryLanguage }
  | { readonly list: readonly [Item, ...Item[]] };

/** One release's notes, in the order they are read. */
export interface ReleaseNotes {
  readonly version: ReleaseNumber;
  /** What the release is for the person using it, in one or two sentences, and the T3 Code it pins. */
  readonly summary: InEveryLanguage;
  /** The release's picture or clip, over its highlights. */
  readonly hero?: Media;
  /** Up to five, the most important first: the update prompt shows them as the release's highlights. */
  readonly highlights: readonly [Highlight, ...Highlight[]];
  readonly areas: readonly [Area, ...Area[]];
  /** How to update and roll back: the protocol, the migrations, each app. */
  readonly updating: readonly [Block, ...Block[]];
  /** What was not tried for real, and what does not work yet. */
  readonly limits: readonly [Block, ...Block[]];
}
