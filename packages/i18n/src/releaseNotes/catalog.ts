// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ReleaseNotes } from "./types.ts";
import { v0_18_0 } from "./v0.18.0.ts";
import { v0_19_0 } from "./v0.19.0.ts";
import { v0_20_0 } from "./v0.20.0.ts";
import { v0_21_0 } from "./v0.21.0.ts";
import { v0_21_1 } from "./v0.21.1.ts";
import { v0_21_2 } from "./v0.21.2.ts";
import { v0_22_0 } from "./v0.22.0.ts";
import { v0_23_0 } from "./v0.23.0.ts";
import { v0_23_1 } from "./v0.23.1.ts";
import { v0_24_0 } from "./v0.24.0.ts";
import { v0_25_0 } from "./v0.25.0.ts";
import { v0_26_0 } from "./v0.26.0.ts";
import { v0_27_0 } from "./v0.27.0.ts";
import { v0_28_0 } from "./v0.28.0.ts";
import { v0_29_0 } from "./v0.29.0.ts";
import { v0_29_1 } from "./v0.29.1.ts";

// Every release's notes, which a client loads only to show them
// (`loadReleaseNotes` in index.ts): each release adds its text in every
// language, and a client's first load needs only the numbers in index.ts.

/** Every release's notes, from 0.18.0 on. */
export const RELEASE_NOTES: ReadonlyArray<ReleaseNotes> = [
  v0_18_0,
  v0_19_0,
  v0_20_0,
  v0_21_0,
  v0_21_1,
  v0_21_2,
  v0_22_0,
  v0_23_0,
  v0_23_1,
  v0_24_0,
  v0_25_0,
  v0_26_0,
  v0_27_0,
  v0_28_0,
  v0_29_0,
  v0_29_1,
];
