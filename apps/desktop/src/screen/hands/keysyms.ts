// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ScreenModifier, ScreenNamedKey } from "@j3-bots/contracts";

// X11's names for what a key writes or does ("keysyms", X Window System
// Protocol, appendix A, and X11's own keysymdef.h). A character has one by
// its Unicode number, and, in the alphabets X11 knew before Unicode, an older
// one, which keyboard layouts still use.

/** The keysym of a character: Latin-1's are its own number, any other's its number marked as Unicode's. */
export const keysymOf = (character: string): number => {
  const code = character.codePointAt(0) ?? 0;
  return (code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff)
    ? code
    : 0x01000000 + code;
};

const UNICODE = 0x01000000;

/**
 * The alphabets of the older keysyms, by the keysym's high byte: its low byte
 * is the character's in that encoding, for the ones the keysyms have.
 */
const ALPHABETS: ReadonlyMap<number, string> = new Map([
  [0x01, "iso-8859-2"],
  [0x02, "iso-8859-3"],
  [0x03, "iso-8859-4"],
  [0x05, "iso-8859-6"],
  [0x06, "koi8-u"],
  [0x07, "iso-8859-7"],
  [0x0c, "iso-8859-8"],
  [0x0d, "windows-874"],
  [0x13, "iso-8859-15"],
]);

/** Where Cyrillic and Greek keysyms leave those encodings, from low byte 0xa1 on; a space is none. */
const APART: ReadonlyMap<number, string> = new Map([
  [0x06, "ђѓёєѕіїјљњћќґўџ№ЂЃЁЄЅІЇЈЉЊЋЌҐЎЏ"],
  [0x07, "ΆΈΉΊΪ ΌΎΫ Ώ  ΅― άέήίϊΐόύϋΰώ"],
]);

const SIGMAS: ReadonlyMap<number, string> = new Map([
  [0x7d2, "Σ"],
  [0x7f2, "σ"],
  [0x7f3, "ς"],
]);

/** The character a keysym writes, or `null` for one that writes none, or that this reading does not know. */
export const characterOf = (keysym: number): string | null => {
  if ((keysym >= 0x20 && keysym <= 0x7e) || (keysym >= 0xa0 && keysym <= 0xff)) {
    return String.fromCodePoint(keysym);
  }
  if (keysym > UNICODE && keysym <= UNICODE + 0x10ffff) {
    return String.fromCodePoint(keysym - UNICODE);
  }
  // The currency signs' are their Unicode numbers as they are.
  if (keysym >= 0x20a0 && keysym <= 0x20ac) return String.fromCodePoint(keysym);
  const sigma = SIGMAS.get(keysym);
  if (sigma !== undefined) return sigma;
  const alphabet = keysym >> 8;
  const low = keysym & 0xff;
  if (low < 0xa1) return null;
  const apart = APART.get(alphabet)?.charAt(low - 0xa1) ?? "";
  if (apart !== "") return apart === " " ? null : apart;
  const encoding = ALPHABETS.get(alphabet);
  if (encoding === undefined) return null;
  const character = new TextDecoder(encoding).decode(Uint8Array.of(low));
  return character === "�" ? null : character;
};

export const NAMED_KEYSYMS: Readonly<Record<ScreenNamedKey, number>> = {
  enter: 0xff0d,
  tab: 0xff09,
  escape: 0xff1b,
  space: 0x20,
  backspace: 0xff08,
  delete: 0xffff,
  insert: 0xff63,
  home: 0xff50,
  end: 0xff57,
  pageup: 0xff55,
  pagedown: 0xff56,
  up: 0xff52,
  down: 0xff54,
  left: 0xff51,
  right: 0xff53,
  f1: 0xffbe,
  f2: 0xffbf,
  f3: 0xffc0,
  f4: 0xffc1,
  f5: 0xffc2,
  f6: 0xffc3,
  f7: 0xffc4,
  f8: 0xffc5,
  f9: 0xffc6,
  f10: 0xffc7,
  f11: 0xffc8,
  f12: 0xffc9,
};

/** The left one of each modifier, then the right one, for a keyboard set up without the left. */
export const MODIFIER_KEYSYMS: Readonly<Record<ScreenModifier, readonly [number, number]>> = {
  ctrl: [0xffe3, 0xffe4],
  alt: [0xffe9, 0xffea],
  shift: [0xffe1, 0xffe2],
  meta: [0xffeb, 0xffec],
};

/** The keys that reach a key's further levels: AltGr, its older self, and the fifth level's. */
export const LEVEL_KEYSYMS: ReadonlySet<number> = new Set([0xfe03, 0xff7e, 0xfe11]);
