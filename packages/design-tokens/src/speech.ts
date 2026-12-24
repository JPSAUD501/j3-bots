// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * How a bot speaks on the person's screen (decision 0192): a closed frame
 * around the thing, and a note whose beak touches the frame, so the words and
 * what they are about read as one. Both lie over other apps, whose colors are
 * their own whatever the theme of J3 Bots, so these never follow it: the
 * bot's color is its light value (`botPalette`), over white edges.
 *
 * The bar's window stands beside a frame as a note does, to ask about it, and
 * another process puts it there: where a note goes is worked out here for both.
 */
import { contrastRatio, mixOklab, parseColor } from "./color.ts";
import { botPalette } from "./botPalette.ts";
import type { BotColor } from "./names.ts";

export const speech = {
  /** The frame's line in the bot's color, in px, and its corners. */
  line: 4,
  radius: 10,
  /** Its white edge, outside the line and inside it, and the page left between that and the target. */
  edge: 1.5,
  clear: 1.5,
  /** A frame is never smaller, whatever it is around, and stays this far inside the screen. */
  smallest: 34,
  inside: 3,
  /** The white edges, and a shadow that is darkest right beyond the outer one: it reads on any page. */
  frameShadow:
    "0 0 0 1.5px #ffffff, inset 0 0 0 1.5px #ffffff, 0 0 2px 2px rgba(0, 0, 0, 0.3), 0 3px 12px 2px rgba(0, 0, 0, 0.28)",
  /** The frame closes on its target from this far outside it, in px, on `slide`. */
  closesFrom: 18,

  ink: "#1a1a1a",
  /** A question's answers: yes in white on `answer`, the other the other way around. */
  answer: "#101012",
  light: "#ffffff",
  /** How much of the bot's color is in a note's ground, over white. */
  tint: 0.14,
  noteEdge: 2.5,
  noteRadius: 16,
  /** A white edge as the frame's, and a shadow that fades within the room the bar's window has around a note. */
  noteShadow:
    "0 0 0 1.5px #ffffff, 0 1px 3px 1.5px rgba(0, 0, 0, 0.2), 0 4px 14px -1px rgba(0, 0, 0, 0.42)",
  /**
   * A note's words, larger on a tall screen, which is looked at from further
   * away, and the widest it gets: one with answers on it has more room.
   */
  text: { size: 18, line: 24, widest: 380, answered: 420 },
  textLarge: { size: 20, line: 27, widest: 420, answered: 460 },
  /** The widest a note gets where it would cover something else at its own width. */
  narrow: 220,
  tall: 1300,
  /** The beak: how wide its foot is, and how far it reaches from the note to the frame. */
  beak: 18,
  reach: 11,
  /** A note stays this far from the screen's edges, and from other notes. */
  margin: 8,
  apart: 6,
  /** The note opens this long after its frame, on `pop`, from this scale. */
  opensAfter: 120,
  opensFrom: 0.86,
  /** Each word shows a beat after the one before, all of them within `wordsWithin`, in ms. */
  word: 35,
  wordsWithin: 600,
} as const;

/** The colors of a bot's frame and note. */
export const speechColors = (
  color: BotColor,
): { readonly ink: string; readonly ground: string } => {
  const ink = botPalette[color].light;
  return { ink, ground: mixOklab(ink, "#ffffff", speech.tint) };
};

/** The edge around words written over any page in `ink`: what parts them from it where the page does not. */
export const speechEdge = (ink: string): string =>
  contrastRatio(parseColor(ink), parseColor(speech.light)) < 2 ? speech.ink : speech.light;

/** How a note's words are set on a screen this high, in its logical pixels. */
export const speechText = (screenHeight: number) =>
  screenHeight >= speech.tall ? speech.textLarge : speech.text;

export interface SpeechArea {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

type SpeechSize = Pick<SpeechArea, "width" | "height">;

const rightOf = ({ x, width }: SpeechArea) => x + width;
const bottomOf = ({ y, height }: SpeechArea) => y + height;

/** `area` with `by` more on every side, or less. */
export const speechGrown = ({ x, y, width, height }: SpeechArea, by: number): SpeechArea => ({
  x: x - by,
  y: y - by,
  width: width + 2 * by,
  height: height + 2 * by,
});

/** What two areas have in common; with no width or no height when that is nothing. */
export const speechShared = (one: SpeechArea, other: SpeechArea): SpeechArea => {
  const x = Math.max(one.x, other.x);
  const y = Math.max(one.y, other.y);
  return {
    x,
    y,
    width: Math.max(0, Math.min(rightOf(one), rightOf(other)) - x),
    height: Math.max(0, Math.min(bottomOf(one), bottomOf(other)) - y),
  };
};

const sizeOf = ({ width, height }: SpeechSize) => width * height;

/** Whether `inner` is all within `outer`. */
export const speechHolds = (outer: SpeechArea, inner: SpeechArea): boolean =>
  sizeOf(speechShared(outer, inner)) === sizeOf(inner);

/**
 * The frame around `target`, its line included: whole on the screen, and never
 * tiny. It is in whole pixels, whatever fraction of one the target ends at:
 * where the notes go is worked out from it, and fractions would not add up.
 */
export const speechFrame = (target: SpeechArea, screen: SpeechSize): SpeechArea => {
  const around = speech.clear + speech.edge + speech.line;
  const side = (start: number, length: number, room: number) => {
    const near = Math.floor(start - around);
    const far = Math.ceil(start + length + around);
    const most = room - 2 * speech.inside;
    const whole = Math.min(most, Math.max(speech.smallest, far - near));
    const from = Math.max(speech.inside, Math.floor((near + far - whole) / 2));
    return { from: Math.min(from, room - speech.inside - whole), whole };
  };
  const across = side(target.x, target.width, screen.width);
  const down = side(target.y, target.height, screen.height);
  return { x: across.from, y: down.from, width: across.whole, height: down.whole };
};

/**
 * How much of `area` there is to read, in square px, of a screen of this
 * size: `cells` says it of each part of it, `columns` across, from 0 to 255.
 */
export const speechReading =
  (
    { columns, cells }: { readonly columns: number; readonly cells: Uint8Array },
    screen: SpeechSize,
  ) =>
  (area: SpeechArea): number => {
    const rows = Math.ceil(cells.length / columns);
    const width = screen.width / columns;
    const height = screen.height / rows;
    const last = (end: number, side: number, count: number) =>
      Math.min(count, Math.ceil(end / side));
    let sum = 0;
    for (
      let row = Math.max(0, Math.floor(area.y / height));
      row < last(bottomOf(area), height, rows);
      row++
    ) {
      for (
        let column = Math.max(0, Math.floor(area.x / width));
        column < last(rightOf(area), width, columns);
        column++
      ) {
        const cell = { x: column * width, y: row * height, width, height };
        sum += ((cells[row * columns + column] ?? 0) / 255) * sizeOf(speechShared(area, cell));
      }
    }
    return sum;
  };

/** How long after one word of a note of this many the next shows, in ms. */
export const speechBeat = (words: number): number =>
  Math.min(speech.word, speech.wordsWithin / words);

/** How long a note of this many words takes to show them all, from its frame on, in ms. */
export const speechShows = (words: number): number => speech.opensAfter + words * speechBeat(words);

/** Where a note stands: the side of the frame's line it is on, and where along that its beak touches. */
export interface SpeechPlace {
  readonly side: "below" | "above" | "right" | "left";
  readonly area: SpeechArea;
  /** On the screen: across it for a note below or above, down it for one at a side. */
  readonly beak: number;
  /** Whether it is whole on the screen, over nothing blocked and not over what its own frame is around. */
  readonly clear: boolean;
}

/** The beak is this far from the note's corner at most, and at least. */
const CORNER = 28;
const LEAST_CORNER = 20;
/** Half a note of one line, whose beak is in its middle. */
const HALF_LINE = 24;
/** What a side costs when another hides no less, in square px of what there is to read. */
const TASTE = { below: 0, right: 400, above: 700, left: 1600 } as const;
/** What a note costs that runs back along its frame, from the far end. */
const BACKWARD = 500;
/** What it costs to hide something it must not, each square px. */
const OVER = 1000;
/** A note goes over what its own frame is around only when it would hide something else beyond doubt. */
const WITHIN = 1_000_000;
/** The highest band of a frame that counts as the line its target is read on. */
const LINE_BAND = 60;

/**
 * The place of a note of `size` about `frame`: whole on the `screen`, over
 * nothing `blocked` while there is such a place, and then where it hides the
 * least of what there is to `read`. Its beak always ends on the frame. About
 * something as large as the screen, it stands within the frame.
 */
export const placeSpeech = (
  frame: SpeechArea,
  size: SpeechSize,
  {
    screen,
    blocked,
    read = () => 0,
  }: {
    readonly screen: SpeechArea;
    readonly blocked: ReadonlyArray<SpeechArea>;
    /** How much there is to read in an area, in square px. */
    readonly read?: (area: SpeechArea) => number;
  },
): SpeechPlace => {
  const room = speechGrown(screen, -speech.margin);
  const slid = (start: number, length: number, from: number, all: number) =>
    Math.max(from, Math.min(start, from + all - length));
  // What stands on the target's own line is read with it: a note hides that last.
  const band: SpeechArea = {
    x: screen.x,
    y: frame.y,
    width: screen.width,
    height: Math.min(frame.height, LINE_BAND),
  };

  const covered = (area: SpeechArea) =>
    blocked.reduce(
      (sum, one) => sum + sizeOf(speechShared(area, one)),
      sizeOf(area) - sizeOf(speechShared(area, room)),
    );
  const candidate = (
    side: SpeechPlace["side"],
    end: boolean,
    within: boolean,
  ): ReadonlyArray<{ readonly place: SpeechPlace; readonly cost: number }> => {
    const flat = side === "below" || side === "above";
    const reach = speech.reach + (within ? speech.line : 0);
    // A note within hangs from the line on the other side of the frame, and points out at it.
    const line = {
      below: within ? frame.y : bottomOf(frame),
      above: within ? bottomOf(frame) : frame.y,
      right: within ? frame.x : rightOf(frame),
      left: within ? rightOf(frame) : frame.x,
    }[side];
    const along = flat
      ? { from: frame.x, length: frame.width, note: size.width, corner: CORNER }
      : { from: frame.y, length: frame.height, note: size.height, corner: HALF_LINE };
    const inset = Math.min(along.corner, along.length / 2);
    const beak = end ? along.from + along.length - inset : along.from + inset;
    const wanted = end ? beak + along.corner - along.note : beak - along.corner;
    const start = flat
      ? slid(wanted, along.note, room.x, room.width)
      : slid(wanted, along.note, room.y, room.height);
    if (beak - start < LEAST_CORNER || start + along.note - beak < LEAST_CORNER) return [];
    const off =
      side === "below" || side === "right"
        ? line + reach
        : line - reach - (flat ? size.height : size.width);
    const area: SpeechArea = flat ? { x: start, y: off, ...size } : { x: off, y: start, ...size };
    const covers = covered(area);
    const clear = covers === 0 && !within;
    const cost =
      OVER * covers +
      read(area) +
      (flat ? 0 : 2 * read(speechShared(area, band))) +
      TASTE[side] +
      (end ? BACKWARD : 0) +
      (within ? WITHIN : 0);
    return [{ place: { side, area, beak, clear }, cost }];
  };
  const candidates = [false, true].flatMap((within) =>
    (["below", "above", "right", "left"] as const).flatMap((side) =>
      [false, true].flatMap((end) => candidate(side, end, within)),
    ),
  );
  const [first, ...others] = candidates;
  // A frame in the screen's very corner leaves a beak no room: the note is by it, whole.
  if (first === undefined) {
    const under = bottomOf(frame) + speech.reach;
    const side = under + size.height <= bottomOf(room) ? "below" : "above";
    const y = side === "below" ? under : frame.y - speech.reach - size.height;
    const area: SpeechArea = {
      x: slid(frame.x, size.width, room.x, room.width),
      y: slid(y, size.height, room.y, room.height),
      ...size,
    };
    return { side, area, beak: frame.x + frame.width / 2, clear: covered(area) === 0 };
  }
  return others.reduce((best, one) => (one.cost < best.cost ? one : best), first).place;
};
