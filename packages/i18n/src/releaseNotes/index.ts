// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Block, ReleaseNotes, ReleaseNumber } from "./types.ts";

// Each release's notes, in every language, shipped with the apps: one file
// per release, `v<x.y.z>.ts`, listed in catalog.ts, and its number listed
// here. The release workflow refuses a tag whose version has none
// (docs/operations/releasing.md).
//
// A client knows from the numbers alone whether there is anything to show;
// it loads the notes, which grow with every release, only once it is going to
// show them. Their pictures and clips don't ship at all: a client loads each
// from the repository as it comes into view (`mediaUrl`).

export type {
  Area,
  Block,
  Feature,
  Highlight,
  InEveryLanguage,
  Item,
  Media,
  ReleaseNotes,
  ReleaseNumber,
} from "./types.ts";

/** Every release with notes, from 0.18.0 on: the releases catalog.ts lists. */
export const RELEASE_NOTES_VERSIONS: ReadonlyArray<ReleaseNumber> = [
  "0.18.0",
  "0.19.0",
  "0.20.0",
  "0.21.0",
  "0.21.1",
  "0.21.2",
  "0.22.0",
  "0.23.0",
  "0.23.1",
  "0.24.0",
  "0.25.0",
  "0.26.0",
  "0.27.0",
  "0.28.0",
  "0.29.0",
  "0.29.1",
];

/** Every release's notes, loaded apart from the code that imports this. */
export const loadReleaseNotes = (): Promise<ReadonlyArray<ReleaseNotes>> =>
  import("./catalog.ts").then(({ RELEASE_NOTES }) => RELEASE_NOTES);

/** Where the repository serves its files from, on the branch releases are cut from. */
const REPOSITORY_FILES = "https://raw.githubusercontent.com/JPSAUD501/j3-bots/main";

/** The host a client loads the notes' pictures and clips from, which its content policy allows. */
export const RELEASE_MEDIA_ORIGIN = new URL(REPOSITORY_FILES).origin;

/** Where the repository serves every release's media folder from. */
const RELEASE_MEDIA = `${REPOSITORY_FILES}/docs/releases/media`;

/**
 * Where a picture or a clip of `version`'s notes is served from. A release's
 * media is committed with its notes before it is tagged, and never changed or
 * removed after (a fix comes under another name), so the address on `main`
 * holds for every app that ever names it. `root` serves the same folders from
 * elsewhere: the web client's development server, before they reach `main`.
 */
export const mediaUrl = (version: ReleaseNumber, file: string, root = RELEASE_MEDIA): string =>
  `${root}/v${version}/${encodeURIComponent(file)}`;

/** A run of a text: plain, or code, which was between backticks. */
export interface Span {
  readonly code: boolean;
  readonly text: string;
  /** Where the run starts in the text, which tells runs apart. */
  readonly at: number;
}

/** `text`'s runs, plain and code, in order; an unpaired backtick stays as it is. */
export const spansOf = (text: string): ReadonlyArray<Span> => {
  const spans: Array<Span> = [];
  const parts = text.split("`");
  // An even number of parts means a backtick has no pair: the last one is plain text.
  const paired =
    parts.length % 2 === 1 ? parts : [...parts.slice(0, -2), parts.slice(-2).join("`")];
  let at = 0;
  paired.forEach((part, index) => {
    if (part.length > 0) spans.push({ code: index % 2 === 1, text: part, at });
    at += part.length + 1;
  });
  return spans;
};

/** A key for a block of "Updating" or "Known limits", from its English text. */
export const blockKey = (block: Block): string => {
  if ("heading" in block) return `heading:${block.heading.en}`;
  if ("text" in block) return `text:${block.text.en}`;
  return `list:${block.list.map((item) => item.text.en).join("\n")}`;
};
