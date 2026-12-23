// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ScreenModifier, ScreenNamedKey } from "@j3-bots/contracts";

// macOS's keys, by the virtual key codes of HIToolbox's Events.h (Read). A
// code names a place on the keyboard: a letter's is the one it has on a US
// (ANSI) keyboard, and the helper finds where the layout in use has it.

export const NAMED_CODES: Readonly<Record<ScreenNamedKey, number>> = {
  enter: 0x24,
  tab: 0x30,
  escape: 0x35,
  space: 0x31,
  backspace: 0x33,
  delete: 0x75,
  // A Mac's keyboard has Help where others have Insert.
  insert: 0x72,
  home: 0x73,
  end: 0x77,
  pageup: 0x74,
  pagedown: 0x79,
  up: 0x7e,
  down: 0x7d,
  left: 0x7b,
  right: 0x7c,
  f1: 0x7a,
  f2: 0x78,
  f3: 0x63,
  f4: 0x76,
  f5: 0x60,
  f6: 0x61,
  f7: 0x62,
  f8: 0x64,
  f9: 0x65,
  f10: 0x6d,
  f11: 0x67,
  f12: 0x6f,
};

/** Each modifier's left key, and its bit in an event's flags (CGEventTypes.h, Read). */
export const MODIFIERS: Readonly<
  Record<ScreenModifier, { readonly code: number; readonly flag: number }>
> = {
  ctrl: { code: 0x3b, flag: 0x40000 },
  alt: { code: 0x3a, flag: 0x80000 },
  shift: { code: 0x38, flag: 0x20000 },
  meta: { code: 0x37, flag: 0x100000 },
};

/** The characters of a US keyboard by code, from 0; `\0` where the code has none of `ScreenKey`'s. */
const ANSI = "asdfhgzxcv\0bqweryt123465=97-80]ou[ip\0lj'k;\\,/nm.\0 `";

/** The code of the key that writes `character` on a US keyboard; `null` when none does. */
export const ansiCode = (character: string): number | null => {
  const code = ANSI.indexOf(character);
  return code === -1 ? null : code;
};

/** The most a keyboard event's own string takes, in UTF-16 units (Assumed: undocumented, and widely met). */
const EVENT_UNITS = 20;

/** `text` in the pieces it is typed in: what a person sees as one character each, cut only where one is longer than an event takes. */
export const piecesOf = (text: string): ReadonlyArray<string> =>
  [...new Intl.Segmenter("und", { granularity: "grapheme" }).segment(text)].flatMap(
    ({ segment }) => {
      const pieces: Array<string> = [];
      let piece = "";
      for (const character of segment) {
        if (piece.length + character.length > EVENT_UNITS) {
          pieces.push(piece);
          piece = "";
        }
        piece += character;
      }
      return [...pieces, piece];
    },
  );
