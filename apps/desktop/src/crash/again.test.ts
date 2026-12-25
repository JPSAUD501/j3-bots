// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vite-plus/test";
import { againIn, SOON_MS } from "./again.ts";

describe("coming back by itself", () => {
  it.each([
    ["the first time", null, 5_000, 0],
    ["again at once", 5_000, 6_000, SOON_MS - 1_000],
    ["long after the last time", 5_000, 5_000 + SOON_MS, 0],
    ["when the clock was set back since", 5_000, 1_000, 0],
  ])("%s", (_when, last, now, wait) => {
    expect(againIn(last, now)).toBe(wait);
  });
});
