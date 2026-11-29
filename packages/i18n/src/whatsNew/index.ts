// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ReleaseNumber, WhatsNewRelease } from "./types.ts";

// "What's new": what each release lets people do, in every language, shipped
// with the apps. One file per release, `v<x.y.z>.ts`, listed in catalog.ts,
// and its number listed here. The release workflow refuses a tag whose
// version has none (docs/operations/releasing.md).
//
// A client knows from the numbers alone whether there is anything to show and
// what is new; it loads the entries, which grow with every release, only once
// it is going to show them.

export type { InEveryLanguage, ReleaseNumber, WhatsNewEntry, WhatsNewRelease } from "./types.ts";

/** Every release with entries, from 0.14.0 on: the releases catalog.ts lists. */
export const WHATS_NEW_VERSIONS: ReadonlyArray<ReleaseNumber> = [
  "0.14.0",
  "0.15.0",
  "0.16.0",
  "0.17.0",
  "0.17.1",
  "0.18.0",
];

/** Every release's entries, loaded apart from the code that imports this. */
export const loadWhatsNew = (): Promise<ReadonlyArray<WhatsNewRelease>> =>
  import("./catalog.ts").then(({ WHATS_NEW }) => WHATS_NEW);
