// SPDX-License-Identifier: AGPL-3.0-or-later
import * as SecureRandom from "effect/crypto/SecureRandom";

// A strong password for a field that asks for a new one, as a browser's
// password generator suggests it: made here, in the main process, and put
// into the page from here; the window's page never holds it.

/** Lowercase letters, uppercase letters and digits, without the ones easily mistaken for another (l, I, O, o, 0, 1). */
const LOWER = "abcdefghijkmnpqrstuvwxyz";
const UPPER = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const DIGITS = "23456789";
/** Symbols most sites take. */
const SYMBOLS = "-_.!";

const CLASSES = [LOWER, UPPER, DIGITS, SYMBOLS] as const;
const ALL = CLASSES.join("");

/** As long as a suggested password is, unless the field takes fewer. */
export const SUGGESTED_LENGTH = 16;
/** The shortest a field may be for one: one of each kind of character. */
const SHORTEST = CLASSES.length;

/**
 * A whole number from 0 up to `bound` (at most 256), each as likely: a byte
 * that falls in the uneven rest above the last whole multiple is drawn again.
 */
const below = (bound: number): number => {
  const limit = 256 - (256 % bound);
  for (;;) {
    const [byte = limit] = SecureRandom.randomBytesUnsafe(1);
    if (byte < limit) return byte % bound;
  }
};

/** One character of `from`, each as likely as the others. */
const pick = (from: string): string => from.charAt(below(from.length));

/**
 * A password of `length` characters (16 when the field sets no lower limit),
 * with at least one lowercase letter, one uppercase letter, one digit and
 * one symbol, in random places. Null when the field takes fewer than one of
 * each.
 */
export const strongPassword = (maxLength: number | null): string | null => {
  const length =
    maxLength === null || maxLength <= 0 ? SUGGESTED_LENGTH : Math.min(maxLength, SUGGESTED_LENGTH);
  if (length < SHORTEST) return null;
  const chars = CLASSES.map(pick);
  while (chars.length < length) chars.push(pick(ALL));
  // Fisher–Yates, so the one of each kind is anywhere.
  for (let index = chars.length - 1; index > 0; index -= 1) {
    const other = below(index + 1);
    const held = chars[index] ?? "";
    chars[index] = chars[other] ?? "";
    chars[other] = held;
  }
  return chars.join("");
};
