// SPDX-License-Identifier: AGPL-3.0-or-later

// Where a tab dragged out of a strip goes, by where the pointer is on the
// screen (decision 0142). The page that holds the pointer tells where it is in
// its own CSS pixels; the main process places that on the screen by the
// page's window, in the screen's pixels Electron places windows in, and finds
// the strip under it, if any, among the browser's windows.

import { TAB_STRIP_MAGNETISM } from "@j3-bots/desktop-bridge";

export interface Point {
  readonly x: number;
  readonly y: number;
}

/** A browser window's page as the screen has it. */
export interface PageArea<Id> {
  readonly id: Id;
  /** Its content's place on the screen (`getContentBounds`). */
  readonly content: { readonly x: number; readonly y: number; readonly width: number };
  /** Its page's zoom: how many of the screen's pixels each of its CSS pixels takes. */
  readonly zoom: number;
  /** How tall its strip's row is at its top, in its CSS pixels (`browserStripRow`). */
  readonly strip: number;
}

/** `at`, in the CSS pixels of the page in `area`, on the screen. */
export const onScreen = <Id>(area: PageArea<Id>, at: Point): Point => ({
  x: area.content.x + at.x * area.zoom,
  y: area.content.y + at.y * area.zoom,
});

/** `point`, on the screen, in the CSS pixels of the page in `area`. */
export const inPage = <Id>(area: PageArea<Id>, point: Point): Point => ({
  x: (point.x - area.content.x) / area.zoom,
  y: (point.y - area.content.y) / area.zoom,
});

/**
 * Whether `at`, in a page's CSS pixels, is over that page's strip, `strip`
 * pixels tall at its top, or near enough to it.
 */
export const overStrip = (at: Point, width: number, strip: number): boolean =>
  at.x >= 0 && at.x <= width && at.y >= -TAB_STRIP_MAGNETISM && at.y <= strip + TAB_STRIP_MAGNETISM;

/**
 * The first of `areas` whose strip is under `point` on the screen; the areas
 * come the one on top first, as best known.
 */
export const stripUnder = <Id>(
  point: Point,
  areas: ReadonlyArray<PageArea<Id>>,
): PageArea<Id> | undefined =>
  areas.find((area) => overStrip(inPage(area, point), area.content.width / area.zoom, area.strip));

/**
 * Where a window goes for the pointer at `point` on the screen to stay on
 * `anchor`, a point in its page's CSS pixels, at `zoom`.
 */
export const windowAt = (point: Point, anchor: Point, zoom: number): Point => ({
  x: Math.round(point.x - anchor.x * zoom),
  y: Math.round(point.y - anchor.y * zoom),
});
