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
const NO_FRAME = 80;

/** How far a pixel's gray may move, of 255, without counting as a change. */
const GRAY_NOISE = 14;
/** How many pixels must have changed: a typed character is a few of them in a small copy. */
const CHANGED_PIXELS = 3;

/** A small gray copy of the screen, one byte a pixel, always of one size for a given screen. */
export type Glance = Uint8Array;

/**
 * What the app's own bar covers in a glance `columns` wide, each number of it
 * a share of the screen's side, from 0 to 1. The bar's eye and its edge move
 * all the time: that is no answer of the screen's, and would keep it from
 * ever holding still.
 */
export interface OwnPart {
  readonly columns: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const blank = (glance: Glance, own: OwnPart | null) => {
  if (own === null) return;
  const { columns } = own;
  const span = (from: number, length: number, pixels: number) => ({
    start: Math.max(0, Math.floor(from * pixels)),
    end: Math.min(pixels, Math.ceil((from + length) * pixels)),
  });
  const across = span(own.x, own.width, columns);
  const down = span(own.y, own.height, Math.floor(glance.length / columns));
  if (across.start >= across.end) return;
  for (let row = down.start; row < down.end; row++) {
    glance.fill(0, row * columns + across.start, row * columns + across.end);
  }
};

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
  /** A picture came, captured `at`, with the bar on `own` of it. */
  readonly saw: (glance: Glance, at: number, own?: OwnPart | null) => void;
  /** Whether the newest picture is the one to give now. */
  readonly ready: (now: number) => boolean;
  /** When to look again if no other picture comes. */
  readonly next: () => number;
}

/**
 * Follows the screen from `asked` until a picture of it is worth giving.
 * `before` is how it looked then, or null when it had not been seen, and
 * `own` what the bar covered of that.
 */
export const settling = (
  asked: number,
  settled: boolean,
  before: Glance | null,
  own: OwnPart | null = null,
): Settling => {
  let last = before;
  let covered = own;
  if (last !== null) blank(last, own);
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
    saw: (glance, at, covers = null) => {
      // Where the bar was in either of the two, as it grows and shrinks.
      blank(glance, covered);
      blank(glance, covers);
      if (last !== null) blank(last, covers);
      covered = covers;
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
