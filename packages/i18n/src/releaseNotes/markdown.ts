// SPDX-License-Identifier: AGPL-3.0-or-later
import { mediaUrl } from "./index.ts";
import type { Block, Feature, Media, ReleaseNotes } from "./types.ts";

// A release's notes as Markdown, in English: the GitHub release's
// description, which the release workflow writes (scripts/release-notes.ts),
// and the text of the bots' `j3-app` skill, which the server's build writes.
//
// The description keeps the layout servers before 0.19.0 read a release's
// highlights from (packages/release, `highlightsOf`): a "What's new" section
// that opens with one bold item per highlight. Everything else of the notes
// follows in that section under deeper headings, which those servers pass
// over.

const PULLS = "https://github.com/JPSAUD501/j3-bots/pull";

/** `text` safe inside an HTML attribute's double quotes. */
const attribute = (text: string): string =>
  text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/**
 * A picture as GitHub shows it, at the size an app does (half its pixels); a
 * clip as its first frame, linking to the clip, since GitHub plays none it
 * doesn't host.
 */
const mediaMarkdown = (version: ReleaseNotes["version"], media: Media): string => {
  const still = mediaUrl(version, media.kind === "image" ? media.file : media.poster);
  const image = `<img src="${still}" alt="${attribute(media.alt.en)}" width="${Math.round(media.width / 2)}">`;
  return media.kind === "image" ? image : `<a href="${mediaUrl(version, media.file)}">${image}</a>`;
};

const pullsOf = (feature: Feature): string =>
  feature.pulls === undefined
    ? ""
    : ` (${feature.pulls.map((pull) => `[#${pull}](${PULLS}/${pull})`).join(", ")})`;

const blocksMarkdown = (blocks: ReadonlyArray<Block>): string =>
  blocks
    .map((block) => {
      if ("heading" in block) return `### ${block.heading.en}`;
      if ("text" in block) return block.text.en;
      return block.list
        .map((item) =>
          [`- ${item.text.en}`, ...(item.items ?? []).map((sub) => `  - ${sub.en}`)].join("\n"),
        )
        .join("\n");
    })
    .join("\n\n");

/** Each area's features, each a heading, its paragraphs, and its picture when `media`. */
const featuresMarkdown = (notes: ReleaseNotes, media: boolean): string =>
  notes.areas
    .map((area) =>
      [
        `### ${area.title.en}`,
        ...area.features.map((feature) =>
          [
            `#### ${feature.title.en}${pullsOf(feature)}`,
            ...feature.body.map((paragraph) => paragraph.en),
            ...(media && feature.media !== undefined
              ? [mediaMarkdown(notes.version, feature.media)]
              : []),
            ...(feature.where === undefined ? [] : [`*${feature.where.en}*`]),
          ].join("\n\n"),
        ),
      ].join("\n\n"),
    )
    .join("\n\n");

const highlightsMarkdown = (notes: ReleaseNotes): string =>
  notes.highlights.map((highlight) => `- **${highlight.text.en}**`).join("\n");

/** The GitHub release's description of `notes`, before the workflow's install section. */
export const releaseMarkdown = (notes: ReleaseNotes): string =>
  [
    notes.summary.en,
    ...(notes.hero === undefined ? [] : [mediaMarkdown(notes.version, notes.hero)]),
    "## What's new",
    highlightsMarkdown(notes),
    featuresMarkdown(notes, true),
    "## Updating",
    blocksMarkdown(notes.updating),
    "## Known limits",
    blocksMarkdown(notes.limits),
  ].join("\n\n") + "\n";

/**
 * What the `j3-app` skill says `notes`' release brought, for a bot to tell its
 * person: the summary, the highlights and every feature, without pictures, or
 * the operator's parts, which the release's page has.
 */
export const releaseText = (notes: ReleaseNotes): string =>
  [notes.summary.en, highlightsMarkdown(notes), featuresMarkdown(notes, false)].join("\n\n");
