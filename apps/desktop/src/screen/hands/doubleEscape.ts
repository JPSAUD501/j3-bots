// SPDX-License-Identifier: AGPL-3.0-or-later
import type { PersonInput } from "./hands.ts";

/** How long after one Esc a second still makes the two one sign to stop. */
const WITHIN_MS = 1_000;

/**
 * What a key the person pressed says: Esc for the second time within a second
 * is `escaped`, anything else `used`. `at` is any clock's reading, in
 * milliseconds. Only whether a key is Esc comes in: which other key it was is
 * nobody's to know.
 */
export const doubleEscape = (): ((escape: boolean, at: number) => PersonInput) => {
  let first: number | null = null;
  return (escape, at) => {
    const second = escape && first !== null && at - first <= WITHIN_MS;
    first = escape && !second ? at : null;
    return second ? "escaped" : "used";
  };
};
