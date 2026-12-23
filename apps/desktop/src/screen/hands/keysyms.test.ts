// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { characterOf, keysymOf } from "./keysyms.ts";

describe("keysyms", () => {
  it("reads the older alphabets' keysyms as layouts use them", () => {
    // keysymdef.h: aogonek, Cyrillic_zhe, Ukrainian_i, Greek_SIGMA, Greek_finalsmallsigma,
    // Greek_alphaaccent, hebrew_shin, Thai_kokai, oe, EuroSign.
    assert.deepStrictEqual(
      [0x1b1, 0x6d6, 0x6a6, 0x7d2, 0x7f3, 0x7b1, 0xcf9, 0xda1, 0x13bd, 0x20ac].map(characterOf),
      ["ą", "ж", "і", "Σ", "ς", "ά", "ש", "ก", "œ", "€"],
    );
  });

  it("takes no key that only does something for one that writes", () => {
    // Return, dead_tilde, ISO_Level3_Shift, XF86AudioMute.
    assert.deepStrictEqual([0xff0d, 0xfe53, 0xfe03, 0x1008ff12].map(characterOf), [
      null,
      null,
      null,
      null,
    ]);
  });

  it("names any character, and reads it back", () => {
    for (const character of ["a", "ç", "ł", "你", "😀"]) {
      assert.strictEqual(characterOf(keysymOf(character)), character);
    }
  });
});
