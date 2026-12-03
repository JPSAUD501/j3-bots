// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from "react";

/**
 * `value`, or the one this gave before while `same` finds the two alike, so
 * what reads it draws again only when what it reads changed. The roster
 * changes with every entry of every conversation, and a bot with each step of
 * its work; what names or draws a bot changes far less.
 */
export function useSettled<T>(value: T, same: (kept: T, next: T) => boolean): T {
  const [kept, setKept] = useState(value);
  if (kept === value || same(kept, value)) return kept;
  setKept(value);
  return value;
}

/** Whether two maps of names hold the same names by the same keys. */
export const sameNames = <K>(kept: ReadonlyMap<K, string>, next: ReadonlyMap<K, string>): boolean =>
  kept.size === next.size && [...next].every(([key, name]) => kept.get(key) === name);
