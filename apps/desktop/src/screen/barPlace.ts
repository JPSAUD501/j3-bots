// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  placeSpeech,
  speech,
  type SpeechArea,
  speechGrown,
  speechHolds,
} from "@j3-bots/design-tokens";
import {
  SCREEN_BAR,
  SCREEN_QUESTION_MARGIN,
  type ScreenBeside,
  type ScreenSpot,
} from "@j3-bots/desktop-bridge/screen";
import { grown, type Rectangle, type Size } from "./geometry.ts";

// Where the bar stands on the screen a bot is on: hanging from the middle of
// its top edge, or where the person dragged it. It moves off what the bot is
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

/** One dragged this near the top edge hangs from it. */
const STICKS = 20;
/**
 * The bar's window: wide enough for the widest bar to grow from the button
 * under the pointer on the smallest one, all of it to that side, and taller
 * than nearly all it may show. It keeps its size while the bar grows and
 * shrinks in it, as one that takes another size and place at once shows a
 * frame of the old one there.
 */
const WINDOW: Size = { width: 730, height: 560 };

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

/** The bar's bounds, hanging from `anchor` and whole on `area` with its corners and its shadow. */
export const barBounds = (anchor: BarAnchor, size: Size, area: Rectangle): Rectangle => {
  const { side, foot } = SCREEN_BAR;
  const right = area.x + area.width - side - size.width;
  const bottom = area.y + area.height - foot - size.height;
  return {
    x: Math.round(between(area.x + side, anchor.x - size.width / 2, right)),
    y: Math.round(between(area.y, anchor.y, bottom)),
    ...size,
  };
};

/** Where the bar goes when the person drags it to `to`: to the edge it hangs from, once near it. */
export const barDragged = (to: BarAnchor, size: Size, area: Rectangle): BarAnchor => {
  const { x, y } = barBounds(to, size, area);
  return { x: x + size.width / 2, y: y - area.y < STICKS ? area.y : y };
};

/**
 * The window of a bar that hangs from `anchor`, whole on `area`, and where in
 * it that is: across from the window's middle, and down from its top.
 */
export const barWindow = (
  anchor: BarAnchor,
  size: Size,
  area: Rectangle,
): { readonly bounds: Rectangle; readonly at: ScreenSpot } => {
  const width = Math.min(WINDOW.width, area.width);
  const tall = Math.max(WINDOW.height, size.height + SCREEN_BAR.foot);
  const height = Math.min(tall, area.height);
  const bounds = {
    x: Math.round(between(area.x, anchor.x - width / 2, area.x + area.width - width)),
    y: Math.round(between(area.y, anchor.y, area.y + area.height - height)),
    width,
    height,
  };
  return { bounds, at: { x: anchor.x - bounds.x - width / 2, y: anchor.y - bounds.y } };
};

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
  const left = area.x + SCREEN_BAR.side + size.width / 2;
  const right = area.x + area.width - SCREEN_BAR.side - size.width / 2;
  const bottom = area.y + area.height - SCREEN_BAR.foot - size.height;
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
