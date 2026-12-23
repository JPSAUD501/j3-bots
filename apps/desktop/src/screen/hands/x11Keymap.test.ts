// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { chordForCharacter, chordForShortcut, type Keymap, nextStretch } from "./x11Keymap.ts";

const SHIFT_KEY = 50;
const ALT_GR = 92;

const key = (groups: ReadonlyArray<ReadonlyArray<number>>, modifiers = 0) => {
  const width = Math.max(0, ...groups.map((levels) => levels.length));
  return {
    // The type of each group, by how many levels it has.
    types: groups.map((levels) => levels.length),
    groupInfo: groups.length,
    width,
    keysyms: groups.flatMap((levels) => Array.from({ length: width }, (_, at) => levels[at] ?? 0)),
    modifiers,
  };
};

/** A keyboard of two layouts, Cyrillic and Latin, and three keys that write nothing. */
const keymap: Keymap = {
  types: [
    { mask: 0, levels: [] },
    { mask: 0, levels: [] },
    { mask: 1, levels: [{ modifiers: 1, level: 1 }] },
    {
      mask: 0x81,
      levels: [
        { modifiers: 0x80, level: 2 },
        { modifiers: 1, level: 1 },
      ],
    },
  ],
  keys: new Map([
    [SHIFT_KEY, key([[0xffe1]], 1)],
    [
      54,
      key([
        [0x6d3, 0x6f3],
        [0x63, 0x43],
      ]),
    ], // с С, c C
    [ALT_GR, key([[0xfe03]], 0x80)],
    [94, key([[0x3f]])], // ?
    [95, key([[0x31, 0x21, 0xb9]])], // 1 ! ¹
    [200, key([])],
    [201, key([])],
    [202, key([])],
  ]),
};

describe("a keyboard's map", () => {
  it("finds the layout's own key for a character, with what to hold for its level", () => {
    assert.deepStrictEqual(chordForCharacter(keymap, 0, "С"), { keycode: 54, held: [SHIFT_KEY] });
    assert.deepStrictEqual(chordForCharacter(keymap, 1, "C"), { keycode: 54, held: [SHIFT_KEY] });
    assert.deepStrictEqual(chordForCharacter(keymap, 0, "¹"), { keycode: 95, held: [ALT_GR] });
    // A key with one group writes the same in the second.
    assert.deepStrictEqual(chordForCharacter(keymap, 1, "?"), { keycode: 94, held: [] });
    assert.isNull(chordForCharacter(keymap, 0, "c"));
  });

  it("finds a shortcut's key on a layout that does not write its letter", () => {
    assert.deepStrictEqual(chordForShortcut(keymap, 0, "c"), { keycode: 54, held: [] });
  });
});

describe("nextStretch", () => {
  const stretch = (text: string, ours: ReadonlyArray<number> = [], map = keymap) =>
    nextStretch(map, 0, new Set(ours), [...text]);

  it("gives each character the layout lacks one key, however often it comes", () => {
    const { length, remap } = stretch("ã1ãõ");
    assert.strictEqual(length, 4);
    assert.deepStrictEqual([...remap.values()], ["ã", "õ"]);
  });

  it("stops before the character there is no key left for", () => {
    assert.strictEqual(stretch("ab1de").length, 4);
  });

  it("gives a key another character only when this stretch does not use the one it has", () => {
    const used: Keymap = {
      ...keymap,
      keys: new Map([
        ...keymap.keys,
        [200, key([[0xe3]])],
        [201, key([[0xf5]])],
        [202, key([[0xe7]])],
      ]),
    };
    const { length, remap } = stretch("ãxy", [200, 201, 202], used);
    assert.strictEqual(length, 3);
    assert.isFalse(remap.has(200));
    assert.deepStrictEqual([...remap.values()].toSorted(), ["x", "y"]);
  });
});
