// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  placeSpeech,
  speech,
  type SpeechArea,
  speechGrown,
  speechHolds,
} from "@j3-bots/design-tokens";
import { SCREEN_QUESTION_MARGIN, type ScreenBeside } from "@j3-bots/desktop-bridge/screen";
import { grown, type Rectangle, type Size } from "./geometry.ts";

// Where the bar stands on the screen a bot is on (decision 0192): at the top,
// in the middle, or where the person dragged it. It moves off what the bot is
// about to use, and off what it shows, and comes back once the bot is done.
// To ask about something on the screen, it leaves its place and stands beside
// that, as the bot's notes do.

/** Where the bar hangs from: the middle of its top edge, on the desktop. */
export interface BarAnchor {
  readonly x: number;
  readonly y: number;
}

/** How near the bar anything may be before the bar moves off it. */
const NEAR = 16;

export const homeAnchor = (area: Rectangle): BarAnchor => ({
  x: area.x + area.width / 2,
  y: area.y,
});

/** Whether they have a point in common; an area with no size is one point. */
const meet = (one: Rectangle, other: Rectangle): boolean =>
  one.x <= other.x + other.width &&
  other.x < one.x + one.width &&
  one.y <= other.y + other.height &&
  other.y < one.y + one.height;

const between = (least: number, value: number, most: number) =>
  Math.max(least, Math.min(value, most));

/** The bar's bounds, hanging from `anchor` and whole on `area`. */
export const barBounds = (anchor: BarAnchor, size: Size, area: Rectangle): Rectangle => ({
  x: Math.round(between(area.x, anchor.x - size.width / 2, area.x + area.width - size.width)),
  y: Math.round(between(area.y, anchor.y, area.y + area.height - size.height)),
  ...size,
});

/**
 * Where the bar goes to leave `parts` of the desktop free, the first that
 * does: where it hangs now, the top, the bottom, then the corners. Null when
 * no place does.
 */
export const barAside = (
  now: BarAnchor,
  size: Size,
  area: Rectangle,
  parts: ReadonlyArray<Rectangle>,
): BarAnchor | null => {
  const middle = area.x + area.width / 2;
  const left = area.x + size.width / 2;
  const right = area.x + area.width - size.width / 2;
  const bottom = area.y + area.height - size.height;
  const places: ReadonlyArray<BarAnchor> = [
    now,
    homeAnchor(area),
    { x: middle, y: bottom },
    { x: left, y: area.y },
    { x: right, y: area.y },
    { x: left, y: bottom },
    { x: right, y: bottom },
  ];
  const free = places.find((place) => {
    const taken = grown(barBounds(place, size, area), NEAR);
    return !parts.some((part) => meet(taken, part));
  });
  return free ?? null;
};

/**
 * Where the bar's window, of `size` with the room its page leaves around the
 * question, stands beside `frame`, and where the question's beak is on it.
 * Null when it would not be whole on `area`.
 */
export const barBeside = (
  frame: SpeechArea,
  size: Size,
  area: Rectangle,
  around: {
    readonly blocked: ReadonlyArray<SpeechArea>;
    readonly read: (area: SpeechArea) => number;
  },
): { readonly bounds: Rectangle; readonly beside: ScreenBeside } | null => {
  const question = {
    width: size.width - 2 * SCREEN_QUESTION_MARGIN,
    height: size.height - 2 * SCREEN_QUESTION_MARGIN,
  };
  const place = placeSpeech(frame, question, {
    // The whole window is on the screen: a system may move one that is not.
    screen: speechGrown(area, speech.margin - SCREEN_QUESTION_MARGIN),
    ...around,
  });
  const window = speechGrown(place.area, SCREEN_QUESTION_MARGIN);
  if (!speechHolds(area, window)) return null;
  const bounds = { ...window, x: Math.round(window.x), y: Math.round(window.y) };
  const across = place.side === "below" || place.side === "above";
  return {
    bounds,
    beside: { side: place.side, beak: place.beak - (across ? bounds.x : bounds.y) },
  };
};
