// SPDX-License-Identifier: AGPL-3.0-or-later

/** Within this long of the last time, coming back by itself again may never end. */
export const SOON_MS = 10 * 60_000;

/**
 * How long until what ended at `now` may come back by itself, when it last
 * did at `last`, in ms: 0 for at once. A person who is there is asked
 * instead of made to wait.
 */
export const againIn = (last: number | null, now: number): number =>
  last === null || now < last ? 0 : Math.max(0, SOON_MS - (now - last));
