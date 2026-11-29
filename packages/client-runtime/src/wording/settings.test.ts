// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vite-plus/test";
import { providerCheckChoices } from "./settings.ts";

describe("providerCheckChoices", () => {
  it("offers a saved interval that is none of the usual ones in its place, before none between starts", () => {
    expect(providerCheckChoices(5)).toEqual([1, 5, 15, 60, 0]);
    expect(providerCheckChoices(30)).toEqual([1, 5, 15, 30, 60, 0]);
    expect(providerCheckChoices(240)).toEqual([1, 5, 15, 60, 240, 0]);
  });
});
