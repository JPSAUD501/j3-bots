// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Schema from "effect/Schema";
import { characterOf } from "../hands/keysyms.ts";

// How a character is typed on GNOME (decision 0193). The compositor takes only
// keys, by their place, so each character is struck as a person would on their
// own layout: with Shift or AltGr held, or an accent's key and then the letter
// where the letter has none of its own. What no key writes is null, and goes
// through the clipboard.

/** The keyboard as the compositor has it, which the program reads. */
export const Layout = Schema.Struct({
  /** What each key writes: its Linux code, the group, the level, the keysym. In the keys' order. */
  keys: Schema.Array(Schema.Tuple([Schema.Int, Schema.Int, Schema.Int, Schema.Int])),
  /** The groups the layout in use may be: more than one when GNOME does not say. */
  groups: Schema.Array(Schema.Int),
  /** Whether an input method takes the keys, to make something else of them. */
  composes: Schema.Boolean,
});
export type Layout = typeof Layout.Type;

/** A key pressed and let go, by its Linux code, and those held around it. */
export interface Stroke {
  readonly code: number;
  readonly around: ReadonlyArray<number>;
}

const SHIFT = 0xffe1;
const ALT_GR = 0xfe03;

/** The levels of a key that Shift, AltGr and both reach, after the bare one. */
const LEVELS = 4;
/** The keypad, whose second level is Num Lock's. */
const isKeypad = (code: number) => code >= 71 && code <= 83;

/** The keysym of each accent's own key, by the mark it leaves on a letter. */
const DEAD_KEYS: ReadonlyMap<string, number> = new Map([
  ["\u0300", 0xfe50],
  ["\u0301", 0xfe51],
  ["\u0302", 0xfe52],
  ["\u0303", 0xfe53],
  ["\u0306", 0xfe55],
  ["\u0308", 0xfe57],
  ["\u030a", 0xfe58],
  ["\u030b", 0xfe59],
  ["\u030c", 0xfe5a],
  ["\u0327", 0xfe5b],
  ["\u0328", 0xfe5c],
]);

/** What an accent's key and then the space bar write. */
const ALONE: ReadonlyMap<string, number> = new Map([
  ["`", 0xfe50],
  ["'", 0xfe51],
  ["^", 0xfe52],
  ["~", 0xfe53],
  ['"', 0xfe57],
]);

/** The keys of `layout` as they are with its `group` in use: a key with fewer groups than that starts over. */
const keysIn = (layout: Layout, group: number) => {
  const counts = new Map<number, number>();
  for (const [code, of] of layout.keys) {
    counts.set(code, Math.max(counts.get(code) ?? 0, of + 1));
  }
  return layout.keys.filter(([code, of]) => of === group % (counts.get(code) ?? 1));
};

/** The key a keysym is on, bare, with `group` in use. */
const bareKey = (keys: Layout["keys"], keysym: number): number | null =>
  keys.find(([, , level, own]) => level === 0 && own === keysym)?.[0] ?? null;

/** The keys held to reach a level of any other; null when the layout has none for it. */
const aroundLevel = (keys: Layout["keys"], level: number): ReadonlyArray<number> | null => {
  const around: Array<number> = [];
  for (const [held, keysym] of [
    [level >= 2, ALT_GR],
    [level % 2 === 1, SHIFT],
  ] as const) {
    const key = held ? bareKey(keys, keysym) : null;
    if (key !== null) around.push(key);
    else if (held) return null;
  }
  return around;
};

/** How to type a character on a group: the strokes, one after another; null when it takes the clipboard. */
const typist = (layout: Layout, group: number) => {
  /** Each keysym's easiest stroke. */
  const strokes = new Map<number, Stroke>();
  const keys = keysIn(layout, group);
  for (let level = 0; level < LEVELS; level += 1) {
    const around = aroundLevel(keys, level);
    if (around === null) continue;
    for (const [code, , at, keysym] of keys) {
      if (at === level && !isKeypad(code) && !strokes.has(keysym)) {
        strokes.set(keysym, { code, around });
      }
    }
  }
  const direct = new Map<string, Stroke>();
  for (const [keysym, stroke] of strokes) {
    const character = characterOf(keysym);
    if (character !== null && !direct.has(character)) direct.set(character, stroke);
  }
  const both = (dead: number | undefined, then: string): ReadonlyArray<Stroke> | null => {
    const accent = dead === undefined ? undefined : strokes.get(dead);
    const letter = direct.get(then);
    return accent === undefined || letter === undefined ? null : [accent, letter];
  };
  return (character: string): ReadonlyArray<Stroke> | null => {
    const own = direct.get(character);
    if (own !== undefined) return [own];
    const alone = ALONE.get(character);
    if (alone !== undefined) return both(alone, " ");
    const [letter = "", mark = "", ...more] = character.normalize("NFD");
    // An acute and a C write Ç in Portuguese and Ć elsewhere.
    if (more.length > 0 || (mark === "\u0301" && /c/i.test(letter))) return null;
    return both(DEAD_KEYS.get(mark), letter);
  };
};

const alike = (one: ReadonlyArray<Stroke>, other: ReadonlyArray<Stroke> | null | undefined) =>
  one.length === other?.length &&
  one.every(
    ({ code, around }, index) =>
      other[index]?.code === code && other[index].around.join() === around.join(),
  );

/**
 * The strokes that type `text`, in the stretches it is struck in, one after
 * another; null when only the clipboard can write it. What an accent's key
 * makes with the next one overtakes the letters struck before it, so each such
 * character begins a stretch, for those to arrive first.
 */
export const stretchesOf = (
  layout: Layout,
  text: string,
): ReadonlyArray<ReadonlyArray<Stroke>> | null => {
  if (layout.composes) return null;
  const [first, ...others] = layout.groups.map((group) => typist(layout, group));
  if (first === undefined) return null;
  let stretch: Array<Stroke> = [];
  const stretches = [stretch];
  for (const character of text.normalize("NFC")) {
    const typed = first(character);
    if (typed === null) return null;
    // Where the layout in use is not known, only what every one of them types alike.
    if (!others.every((other) => alike(typed, other(character)))) return null;
    if (typed.length > 1 && stretch.length > 0) stretches.push((stretch = []));
    stretch.push(...typed);
  }
  return stretches;
};

/**
 * The stroke of a shortcut's character, on a key that writes it bare or with
 * Shift; null for none. On a layout that does not write it, as Ctrl+C's `c` on
 * a Cyrillic one, it is the key that writes it on another of the keymap's,
 * where GNOME always keeps the language's own: apps know to read it as that.
 */
export const shortcutOf = (layout: Layout, character: string): Stroke | null => {
  for (const group of new Set([...layout.groups, 0, 1, 2, 3])) {
    const keys = keysIn(layout, group);
    for (const level of [0, 1]) {
      const around = aroundLevel(keys, level);
      const key = keys.find(
        ([code, , at, keysym]) =>
          at === level && !isKeypad(code) && characterOf(keysym) === character,
      );
      if (key !== undefined && around !== null) return { code: key[0], around };
    }
  }
  return null;
};

/** The code of the key that has a keysym of its own, as Enter's or Ctrl's; null for none. */
export const keyOf = (layout: Layout, keysym: number): number | null =>
  bareKey(keysIn(layout, layout.groups[0] ?? 0), keysym);
