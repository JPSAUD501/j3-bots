// SPDX-License-Identifier: AGPL-3.0-or-later
// The way a bot's pointer goes across the screen (decision 0194). A drag is
// drawn by the page and done by the hands: one path and one time for both, so
// what the person sees is where it is. Where it only goes, the page draws the
// path, and the run waits as long.

/** How long the bot's pointer takes to come from under its bar, the first time it is used. */
export const ARRIVES_MS = 420;

/** What a drag waits after the press, and before it lets go, for the app to take up the drag and the drop. */
export const GRIP_MS = 80;

interface Point {
  readonly x: number;
  readonly y: number;
}

/** The pointer's way: how long it takes, and where it is at a `share` of that, from 0 to 1. */
export interface Travel {
  readonly ms: number;
  readonly at: (share: number) => Point;
}

/**
 * How long the bot's pointer takes to go from one point to another, holding
 * nothing: long enough for the eye to go with it, and hardly longer for a far
 * one than for a near one. About 210 ms for 100 px, and 400 for 700.
 */
export const glideBetween = (from: Point, to: Point): number => {
  const distance = Math.hypot(to.x - from.x, to.y - from.y);
  return distance < 1 ? 0 : Math.min(480, Math.round(100 + 82 * Math.log2(1 + distance / 60)));
};

/**
 * The way a drag goes from one point to another: longer for a longer one, between 120 and
 * 300 ms, slow at both ends so the eye finds it. Whole units, and the last
 * one is `to` itself.
 */
export const travelBetween = (from: Point, to: Point): Travel => {
  const distance = Math.hypot(to.x - from.x, to.y - from.y);
  return {
    ms: distance < 1 ? 0 : Math.min(300, 120 + distance / 6),
    at: (share) => {
      if (share >= 1) return to;
      const eased = share < 0.5 ? 4 * share ** 3 : 1 - (2 - 2 * share) ** 3 / 2;
      return {
        x: Math.round(from.x + (to.x - from.x) * eased),
        y: Math.round(from.y + (to.y - from.y) * eased),
      };
    },
  };
};
