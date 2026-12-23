// SPDX-License-Identifier: AGPL-3.0-or-later
import { type Reply, readUint8, readUint16, readUint32 } from "../../x11.ts";
import { characterOf, LEVEL_KEYSYMS } from "./keysyms.ts";

// A keyboard's map, as the X Keyboard Extension gives it (XKB protocol,
// XkbGetMap): what each key writes, by the layout in use (its "group") and by
// the modifiers held with it (its "level"). Read whole and asked here, so the
// app presses the layout's own key for a character wherever it has one.

/** Shift and Caps Lock among the eight modifiers of an X keyboard's state. */
const SHIFT = 1;
export const CAPS_LOCK = 2;

interface KeyType {
  /** The modifiers this type looks at. */
  readonly mask: number;
  /** The level each of their combinations reaches; any other reaches the first. */
  readonly levels: ReadonlyArray<{ readonly modifiers: number; readonly level: number }>;
}

interface Key {
  /** The key's type in each group, by its number. */
  readonly types: ReadonlyArray<number>;
  /** How a group past the key's own is brought back among them. */
  readonly groupInfo: number;
  /** Levels per group, as its keysyms are laid out. */
  readonly width: number;
  readonly keysyms: ReadonlyArray<number>;
  /** The modifiers it holds while it is down. */
  readonly modifiers: number;
}

export interface Keymap {
  readonly types: ReadonlyArray<KeyType>;
  /** By keycode, from the lowest one the server has. */
  readonly keys: ReadonlyMap<number, Key>;
}

/** What to press for a keysym: a key, and the keys held around it to reach its level. */
export interface Chord {
  readonly keycode: number;
  readonly held: ReadonlyArray<number>;
}

/** The map an XkbGetMap reply holds, asked for its types, its keysyms and its modifiers; `null` when it is cut short. */
export const parseKeymap = (reply: Reply): Keymap | null => {
  if (reply.length < 40) return null;
  try {
    const typeCount = readUint8(reply, 15);
    const firstKey = readUint8(reply, 17);
    const keyCount = readUint8(reply, 20);
    const modifierCount = readUint8(reply, 33);
    let at = 40;
    const types: Array<KeyType> = [];
    for (let index = 0; index < typeCount; index += 1) {
      const mask = readUint8(reply, at);
      const entries = readUint8(reply, at + 5);
      const preserves = readUint8(reply, at + 6) !== 0;
      at += 8;
      const levels: Array<KeyType["levels"][number]> = [];
      for (let entry = 0; entry < entries; entry += 1) {
        if (readUint8(reply, at) !== 0) {
          levels.push({ modifiers: readUint8(reply, at + 1), level: readUint8(reply, at + 2) });
        }
        at += 8;
      }
      if (preserves) at += entries * 4;
      types.push({ mask, levels });
    }
    const keys = new Map<number, Key>();
    for (let index = 0; index < keyCount; index += 1) {
      const groupInfo = readUint8(reply, at + 4);
      const keysymCount = readUint16(reply, at + 6);
      const symbolsAt = at + 8;
      keys.set(firstKey + index, {
        types: [0, 1, 2, 3].slice(0, groupInfo & 0x0f).map((group) => readUint8(reply, at + group)),
        groupInfo,
        width: readUint8(reply, at + 5),
        keysyms: Array.from({ length: keysymCount }, (_, symbol) =>
          readUint32(reply, symbolsAt + symbol * 4),
        ),
        modifiers: 0,
      });
      at = symbolsAt + keysymCount * 4;
    }
    for (let index = 0; index < modifierCount; index += 1) {
      const keycode = readUint8(reply, at);
      const key = keys.get(keycode);
      if (key !== undefined) keys.set(keycode, { ...key, modifiers: readUint8(reply, at + 1) });
      at += 2;
    }
    return { types, keys };
  } catch (cause) {
    // A read past the reply's end: the server's counts and its bytes disagree.
    if (cause instanceof RangeError) return null;
    throw cause;
  }
};

/** The group a key uses while the keyboard is in `group`: the same, or, past its last, the one it says. */
const groupOf = (key: Key, group: number): number => {
  const count = key.types.length;
  if (group < count) return group;
  switch (key.groupInfo & 0xc0) {
    case 0x40:
      return count - 1;
    case 0x80: {
      const redirected = (key.groupInfo & 0x30) >> 4;
      return redirected < count ? redirected : 0;
    }
    default:
      return group % count;
  }
};

/** The key to hold for one modifier of a level: Shift, AltGr or the like. */
const levelKey = (keymap: Keymap, modifier: number): number | null => {
  for (const [keycode, key] of keymap.keys) {
    if (key.modifiers !== modifier) continue;
    const first = key.keysyms[0] ?? 0;
    if (modifier === SHIFT ? first === 0xffe1 || first === 0xffe2 : LEVEL_KEYSYMS.has(first)) {
      return keycode;
    }
  }
  return null;
};

const levelKeys = (keymap: Keymap, modifiers: number): ReadonlyArray<number> | null => {
  const keys: Array<number> = [];
  for (let modifier = 1; modifier <= 0x80; modifier <<= 1) {
    if ((modifiers & modifier) === 0) continue;
    const key = levelKey(keymap, modifier);
    if (key === null) return null;
    keys.push(key);
  }
  return keys;
};

/**
 * The simplest way to `matches`' keysym with the keyboard in `group` and
 * nothing locked: the fewest keys held, Shift before AltGr, then the lowest
 * key. `null` when no key of the group reaches it.
 */
const chordFor = (
  keymap: Keymap,
  group: number,
  matches: (keysym: number) => boolean,
): Chord | null => {
  let best: Chord | null = null;
  let least = Number.POSITIVE_INFINITY;
  for (const [keycode, key] of keymap.keys) {
    if (key.types.length === 0) continue;
    const used = groupOf(key, group);
    const type = keymap.types[key.types[used] ?? 0];
    for (let level = 0; level < key.width; level += 1) {
      if (!matches(key.keysyms[used * key.width + level] ?? 0)) continue;
      // Nothing held reaches the first level: no key does it in fewer.
      if (level === 0) return { keycode, held: [] };
      for (const reached of type?.levels ?? []) {
        if (reached.level !== level) continue;
        const held = levelKeys(keymap, reached.modifiers);
        if (held === null) continue;
        const cost = held.length + ((reached.modifiers & ~SHIFT) === 0 ? 0 : 0.5);
        if (cost < least) {
          best = { keycode, held };
          least = cost;
        }
      }
    }
  }
  return best;
};

export const chordForKeysym = (keymap: Keymap, group: number, keysym: number): Chord | null =>
  chordFor(keymap, group, (held) => held === keysym);

export const chordForCharacter = (keymap: Keymap, group: number, character: string): Chord | null =>
  chordFor(keymap, group, (held) => held !== 0 && characterOf(held) === character);

/** Where a US keyboard has each character, by the keycodes every Linux keyboard has (evdev's, plus 8). */
const US_POSITIONS: ReadonlyMap<string, number> = new Map(
  (
    [
      [10, "1234567890-="],
      [24, "qwertyuiop[]"],
      [38, "asdfghjkl;'`"],
      [51, "\\zxcvbnm,./"],
    ] as const
  ).flatMap(([first, characters]) =>
    [...characters].map((character, index) => [character, first + index] as const),
  ),
);

/**
 * What to press for a shortcut's character. On a layout that does not write
 * it, as Ctrl+C's `c` on a Cyrillic one, a person presses the key that writes
 * it on another of their layouts, or on a US keyboard, and apps know to read
 * it as that. `null` for none.
 */
export const chordForShortcut = (
  keymap: Keymap,
  group: number,
  character: string,
): Chord | null => {
  for (const layout of new Set([group, 0, 1, 2, 3])) {
    const chord = chordForCharacter(keymap, layout, character);
    if (chord !== null) return chord;
  }
  const keycode = US_POSITIONS.get(character);
  return keycode !== undefined && keymap.keys.has(keycode) ? { keycode, held: [] } : null;
};

/** Every key that writes `keysym` with nothing held, in any group. */
export const keysOf = (keymap: Keymap, keysym: number): ReadonlySet<number> =>
  new Set(
    [...keymap.keys].flatMap(([keycode, key]) =>
      key.types.some((_, group) => key.keysyms[group * key.width] === keysym) ? [keycode] : [],
    ),
  );

/** The keycodes that write and hold nothing, which no key of the keyboard sends: the highest first. */
export const spareKeys = (keymap: Keymap): ReadonlyArray<number> =>
  [...keymap.keys]
    .filter(([, key]) => key.modifiers === 0 && key.keysyms.every((keysym) => keysym === 0))
    .map(([keycode]) => keycode)
    .toReversed();

/** A run of characters typed with one map: how many, and what each spare key must write for it. */
export interface Stretch {
  readonly length: number;
  readonly remap: ReadonlyMap<number, string>;
}

/**
 * The longest start of `characters` this keyboard can type once spare keys
 * write what the layout does not. `ours` are the keys given a character
 * before, which may be given another when no spare is left, except one this
 * same stretch uses. A length of 0: not even the first can be typed.
 */
export const nextStretch = (
  keymap: Keymap,
  group: number,
  ours: ReadonlySet<number>,
  characters: ReadonlyArray<string>,
): Stretch => {
  const spares = spareKeys(keymap);
  const missing = new Set<string>();
  const kept = new Set<number>();
  const seen = new Set<string>();
  let length = 0;
  for (const character of characters) {
    if (!seen.has(character)) {
      const chord = chordForCharacter(keymap, group, character);
      const keeps = chord !== null && ours.has(chord.keycode);
      const needed = missing.size + kept.size + (chord === null || keeps ? 1 : 0);
      if (needed > spares.length + ours.size) break;
      if (chord === null) missing.add(character);
      else if (keeps) kept.add(chord.keycode);
      seen.add(character);
    }
    length += 1;
  }
  const free = [...spares, ...[...ours].filter((keycode) => !kept.has(keycode))];
  return {
    length,
    remap: new Map(
      [...missing].flatMap((character, index) => {
        const keycode = free[index];
        return keycode === undefined ? [] : [[keycode, character] as const];
      }),
    ),
  };
};
