// SPDX-License-Identifier: AGPL-3.0-or-later
import type { WhatsNewRelease } from "./types.ts";
import { v0_14_0 } from "./v0.14.0.ts";
import { v0_15_0 } from "./v0.15.0.ts";
import { v0_16_0 } from "./v0.16.0.ts";
import { v0_17_0 } from "./v0.17.0.ts";
import { v0_17_1 } from "./v0.17.1.ts";
import { v0_18_0 } from "./v0.18.0.ts";

// Every release's entries, which a client loads only to show them
// (`loadWhatsNew` in index.ts): each release adds its text in every language,
// and a client's first load needs only the numbers in index.ts.

/** Every release's entries, from 0.14.0 on. */
export const WHATS_NEW: ReadonlyArray<WhatsNewRelease> = [
  v0_14_0,
  v0_15_0,
  v0_16_0,
  v0_17_0,
  v0_17_1,
  v0_18_0,
];
