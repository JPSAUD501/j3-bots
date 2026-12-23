// SPDX-License-Identifier: AGPL-3.0-or-later
// When a picture of the screen is worth giving to the bot (decision 0192):
// after an action, once the screen has answered it and holds still again;
// otherwise as soon as there is one from after it was asked for.

/** How long a changed screen must hold still before it counts as settled, in ms. */
const STILL = 100;
/** How long a screen that shows no change is waited for: the action changed nothing to see. */
const NO_CHANGE = 400;
/** The longest wait for a screen that never holds still, as one that plays a video. */
const NEVER_STILL = 1500;
/**
 * How long to wait for a new picture when one that is not settled will do.
 * The system sends none of a screen that did not change, so past this the
 * newest one still shows it as it is.
 */
const NO_FRAME = 150;

/** How far a pixel's gray may move, of 255, without counting as a change. */
const GRAY_NOISE = 14;
/** How many pixels must have changed: a typed character is a few of them in a small copy. */
const CHANGED_PIXELS = 3;

/** A small gray copy of the screen, one byte a pixel, always of one size for a given screen. */
export type Glance = Uint8Array;

/** Whether two glances of the screen show something different. */
const differs = (before: Glance, after: Glance): boolean => {
  if (before.length !== after.length) return true;
  let changed = 0;
  for (let at = 0; at < after.length; at++) {
    if (Math.abs((before[at] ?? 0) - (after[at] ?? 0)) > GRAY_NOISE) {
      changed++;
      if (changed >= CHANGED_PIXELS) return true;
    }
  }
  return false;
};

/** One wait for a picture, from when it was asked for. Times are all on one clock, in ms. */
export interface Settling {
  /** A picture came, captured `at`. */
  readonly saw: (glance: Glance, at: number) => void;
  /** Whether the newest picture is the one to give now. */
  readonly ready: (now: number) => boolean;
  /** When to look again if no other picture comes. */
  readonly next: () => number;
}

/**
 * Follows the screen from `asked` until a picture of it is worth giving.
 * `before` is how it looked then, or null when it had not been seen.
 */
export const settling = (asked: number, settled: boolean, before: Glance | null): Settling => {
  let last = before;
  /** The latest picture from after the ask. */
  let fresh = false;
  let changedAt: number | null = null;
  const next = () => {
    if (!settled) return fresh ? asked : asked + NO_FRAME;
    return changedAt === null
      ? asked + NO_CHANGE
      : Math.min(changedAt + STILL, asked + NEVER_STILL);
  };
  return {
    saw: (glance, at) => {
      if (at >= asked) {
        fresh = true;
        if (last !== null && differs(last, glance)) changedAt = at;
      }
      last = glance;
    },
    ready: (now) => now >= next(),
    next,
  };
};
