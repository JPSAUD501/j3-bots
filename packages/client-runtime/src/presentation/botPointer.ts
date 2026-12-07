// SPDX-License-Identifier: AGPL-3.0-or-later
import { pointer } from "@j3-bots/design-tokens";
import type { Point } from "./browser.ts";

// A bot's pointer over a page it browses, the same on a phone, on the web
// and on the desktop: where it moves while the person holds the tab. How it
// moves is `pointerMotion.ts`; how it looks is `pointer` in the tokens.

/**
 * Where a pointer at `at`, as shares of the page, moves to while the person
 * holds the tab, in pixels from where it points: aside, to where the page has
 * room, so it is out of the person's way.
 */
export const pointerAside = (at: Point): Point => ({
  x: (at.x > 0.6 ? -1 : 1) * pointer.aside.x,
  y: (at.y > 0.6 ? -1 : 1) * pointer.aside.y,
});
