// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { type Layout, shortcutOf, stretchesOf } from "./typing.ts";

const ALT_GR = 100;
const SHIFT = 42;

/** A key of one group for each list, with the keysym of each of its levels. */
const key = (code: number, ...groups: ReadonlyArray<ReadonlyArray<number>>): Layout["keys"] =>
  groups.flatMap((levels, group) =>
    levels.map((keysym, level) => [code, group, level, keysym] as const),
  );

const COMMON = [...key(SHIFT, [0xffe1]), ...key(ALT_GR, [0xfe03]), ...key(57, [0x20])];

/** Part of the Brazilian layout. */
const brazilian: Layout = {
  keys: [
    ...COMMON,
    ...key(18, [0x65, 0x45, 0xb0]), // e E °
    ...key(26, [0xfe51, 0xfe50, 0xb4]), // dead acute, dead grave, ´
    ...key(30, [0x61, 0x41]), // a A
    ...key(39, [0xe7, 0xc7]), // ç Ç
    ...key(40, [0xfe53, 0xfe52]), // dead tilde, dead circumflex
    ...key(46, [0x63, 0x43]), // c C
    ...key(72, [0xff97, 0x38]), // the keypad's Up, 8
  ],
  groups: [0],
  composes: false,
};

/** Cyrillic and Latin, on the same keys. */
const russian = (groups: ReadonlyArray<number>): Layout => ({
  keys: [
    ...COMMON,
    ...key(2, [0x31, 0x21], [0x31, 0x21]), // 1 !, on both
    ...key(46, [0x6d3, 0x6f3], [0x63, 0x43]), // с С, c C
  ],
  groups,
  composes: false,
});

const strokes = (layout: Layout, text: string) => stretchesOf(layout, text)?.flat() ?? null;

describe("how a text is typed", () => {
  it("strikes each character's own key, with what reaches its level held", () => {
    assert.deepStrictEqual(strokes(brazilian, "çÇ°"), [
      { code: 39, around: [] },
      { code: 39, around: [SHIFT] },
      { code: 18, around: [ALT_GR] },
    ]);
  });

  it("strikes an accent and its letter where the letter has no key", () => {
    assert.deepStrictEqual(strokes(brazilian, "àÃ"), [
      { code: 26, around: [SHIFT] },
      { code: 30, around: [] },
      { code: 40, around: [] },
      { code: 30, around: [SHIFT] },
    ]);
    // The accent alone, by the space bar.
    assert.deepStrictEqual(strokes(brazilian, "~"), [
      { code: 40, around: [] },
      { code: 57, around: [] },
    ]);
  });

  it("begins a stretch at each letter made with an accent's key", () => {
    const lengths = (text: string) => stretchesOf(brazilian, text)?.map(({ length }) => length);
    assert.deepStrictEqual(lengths("caça"), [4]);
    assert.deepStrictEqual(lengths("eçã à"), [2, 3, 2]);
    assert.deepStrictEqual(lengths("é"), [2]);
  });

  it("leaves to the clipboard what the layout does not write", () => {
    assert.isNull(strokes(brazilian, "a€"));
    // On the keypad only, where Num Lock decides.
    assert.isNull(strokes(brazilian, "8"));
    // Ç on this layout, Ć on others.
    assert.isNull(strokes(brazilian, "ć"));
    assert.isNull(strokes({ ...brazilian, composes: true }, "a"));
  });

  it("types on the layout in use, and when it is not known only what all of them write alike", () => {
    assert.deepStrictEqual(strokes(russian([0]), "с"), [{ code: 46, around: [] }]);
    assert.isNull(strokes(russian([0]), "c"));
    assert.deepStrictEqual(strokes(russian([1]), "c"), [{ code: 46, around: [] }]);
    assert.isNull(strokes(russian([0, 1]), "c"));
    assert.deepStrictEqual(strokes(russian([0, 1]), "!"), [{ code: 2, around: [SHIFT] }]);
  });

  it("finds a shortcut's key on another layout when the one in use does not write it", () => {
    assert.deepStrictEqual(shortcutOf(russian([0]), "c"), { code: 46, around: [] });
    assert.deepStrictEqual(shortcutOf(russian([0]), "!"), { code: 2, around: [SHIFT] });
    assert.isNull(shortcutOf(russian([0]), "€"));
  });
});
