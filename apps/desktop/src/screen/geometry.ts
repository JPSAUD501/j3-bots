// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ScreenArea, ScreenPoint } from "@j3-bots/contracts";
import type { ScreenSpot } from "@j3-bots/desktop-bridge/screen";

// Three measures of one screen (decision 0192): a picture's pixels, which the
// model points at; the screen's logical pixels from its top left, a
// `ScreenSpot`, which the marks and the bar are placed by; and the desktop's,
// across its screens, by which the system places windows.

export interface Size {
  readonly width: number;
  readonly height: number;
}

export interface Rectangle extends Size {
  readonly x: number;
  readonly y: number;
}

/** The least size that both fit in. */
export const larger = (a: Size, b: Size): Size => ({
  width: Math.max(a.width, b.width),
  height: Math.max(a.height, b.height),
});

/** The middle of a picture's pixel, on the screen it shows. */
export const spotOf = ({ x, y }: ScreenPoint, picture: Size, screen: Size): ScreenSpot => ({
  x: ((x + 0.5) * screen.width) / picture.width,
  y: ((y + 0.5) * screen.height) / picture.height,
});

const pixel = (at: number, side: number, pixels: number): number =>
  Math.min(pixels - 1, Math.max(0, Math.floor((at * pixels) / side)));

/** The pixel of a picture that shows a spot of its screen, at the nearest edge when it is off it. */
export const pixelOf = ({ x, y }: ScreenSpot, picture: Size, screen: Size): ScreenPoint => ({
  x: pixel(x, screen.width, picture.width),
  y: pixel(y, screen.height, picture.height),
});

export const contains = (area: Rectangle, { x, y }: ScreenSpot): boolean =>
  x >= area.x && y >= area.y && x < area.x + area.width && y < area.y + area.height;

/** `area` with `by` more on every side. */
export const grown = (area: Rectangle, by: number): Rectangle => ({
  x: area.x - by,
  y: area.y - by,
  width: area.width + 2 * by,
  height: area.height + 2 * by,
});

/** Where a point of the desktop is on a picture of the screen at `bounds`; null when it is not on it. */
export const pointOn = (at: ScreenSpot, bounds: Rectangle, picture: Size): ScreenPoint | null =>
  contains(bounds, at)
    ? pixelOf({ x: at.x - bounds.x, y: at.y - bounds.y }, picture, bounds)
    : null;

/** What a window at `area` covers of a picture of the screen at `bounds`; null when nothing. */
export const areaOn = (area: Rectangle, bounds: Rectangle, picture: Size): ScreenArea | null => {
  const left = Math.max(area.x, bounds.x);
  const top = Math.max(area.y, bounds.y);
  const right = Math.min(area.x + area.width, bounds.x + bounds.width);
  const bottom = Math.min(area.y + area.height, bounds.y + bounds.height);
  if (left >= right || top >= bottom) return null;
  return {
    from: pixelOf({ x: left - bounds.x, y: top - bounds.y }, picture, bounds),
    to: pixelOf({ x: right - 1 - bounds.x, y: bottom - 1 - bounds.y }, picture, bounds),
  };
};

/** The least area that holds both. */
export const union = (a: Rectangle, b: Rectangle): Rectangle => {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
};

/** `spot` of a screen of `from`'s size, on the same screen measured as `to`. */
export const across = (spot: ScreenSpot, from: Size, to: Size): ScreenSpot => ({
  x: (spot.x * to.width) / from.width,
  y: (spot.y * to.height) / from.height,
});

/** Where the middle of `area` is on the desktop its `screens` make: the share of the way across it and down it. */
export const shareOf = (area: Rectangle, screens: ReadonlyArray<Rectangle>): ScreenSpot => {
  const desktop = screens.reduce(union, area);
  return {
    x: (area.x + area.width / 2 - desktop.x) / desktop.width,
    y: (area.y + area.height / 2 - desktop.y) / desktop.height,
  };
};
