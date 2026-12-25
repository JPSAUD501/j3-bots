// SPDX-License-Identifier: AGPL-3.0-or-later
import type { WindowState } from "./settings.ts";

/** A rectangle on the screen, as Electron gives a display's work area. */
export interface Area {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface Size {
  readonly width: number;
  readonly height: number;
}

/**
 * A window's sizes: where it opens on a first launch, or when its place is
 * on a display that is gone, and the least it may be.
 */
interface WindowSizes {
  readonly size: Size;
  readonly min: Size;
}

/** The main window's sizes. */
const MAIN_WINDOW_SIZE: WindowSizes = {
  size: { width: 1200, height: 800 },
  min: { width: 480, height: 400 },
};
export const MIN_SIZE = MAIN_WINDOW_SIZE.min;

/** The browser's own window's sizes. */
export const BROWSER_WINDOW_SIZE: WindowSizes = {
  size: { width: 1280, height: 860 },
  min: { width: 480, height: 360 },
};

/** An app's own window's sizes: room for one app, beside the main window. */
export const APP_WINDOW_SIZE: WindowSizes = {
  size: { width: 480, height: 720 },
  min: { width: 320, height: 320 },
};

/** A pop-up's sizes, where its page did not say: room for a sign-in. */
export const POPUP_WINDOW_SIZE: WindowSizes = {
  size: { width: 500, height: 640 },
  min: { width: 240, height: 160 },
};

/** How much of `a` lies on `b`, in square pixels. */
const overlap = (a: Area, b: Area) =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(value, high));

/**
 * Where a window opens: where it closed, moved and shrunk as needed to lie
 * whole on the work area of the display it overlaps most, so its top row,
 * which moves it, is always within reach. When it overlaps no display the system has now, at
 * its default size, placed by the system.
 */
export const openingBounds = (
  saved: WindowState | null,
  displays: ReadonlyArray<Area>,
  { size, min }: WindowSizes = MAIN_WINDOW_SIZE,
): {
  readonly bounds: Partial<Area> & Size;
  readonly maximized: boolean;
} => {
  if (saved === null) return { bounds: size, maximized: false };
  const best = displays.reduce<{ area: Area; shared: number } | null>((found, area) => {
    const shared = overlap(saved, area);
    return shared > (found?.shared ?? 0) ? { area, shared } : found;
  }, null);
  if (best === null) return { bounds: size, maximized: saved.maximized };
  const { area } = best;
  const width = clamp(saved.width, min.width, area.width);
  const height = clamp(saved.height, min.height, area.height);
  return {
    bounds: {
      x: clamp(saved.x, area.x, area.x + area.width - width),
      y: clamp(saved.y, area.y, area.y + area.height - height),
      width,
      height,
    },
    maximized: saved.maximized,
  };
};
