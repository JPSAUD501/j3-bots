// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics globalConsole:off -- a tool run by plain Node, outside any Effect program.
//
// Prints a release's notes as the GitHub release's description, in Markdown,
// from packages/i18n/src/releaseNotes/v<x.y.z>.ts: what the Release workflow
// writes on the draft, before its install section
// (docs/operations/releasing.md).
//
//   node scripts/release-notes.ts <version>
//
// A release candidate, `x.y.z-rc.n`, prints the notes of the release it leads
// to. A version with no notes fails.
import { RELEASE_NOTES } from "../packages/i18n/src/releaseNotes/catalog.ts";
import { releaseMarkdown } from "../packages/i18n/src/releaseNotes/markdown.ts";

const [version] = process.argv.slice(2);
const release = /^(\d+\.\d+\.\d+)(?:-rc\.\d+)?$/.exec(version ?? "")?.[1];
const notes = RELEASE_NOTES.find((candidate) => candidate.version === release);
if (notes === undefined) {
  console.error(
    `No release notes for ${version ?? "(no version given)"}: write packages/i18n/src/releaseNotes/v<x.y.z>.ts and list it (docs/operations/releasing.md).`,
  );
  process.exit(1);
}
process.stdout.write(releaseMarkdown(notes));
