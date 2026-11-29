// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * J3 Browser's icon art, drawn by `raster/appIcon.ts` like the app's own. It
 * is a module of its own so that only what draws J3 Browser's icon loads it:
 * the rasterizer a client loads for avatars and the app's icon never reads
 * the pointer's tokens.
 */
import { iconArt, type IconArt, type PointerArrow } from "./appIconArt.ts";
import { pointer } from "./pointer.ts";

/** A bot's own rounded arrow (`pointer.ts`). */
const botArrow: PointerArrow = { path: pointer.arrow, box: pointer.box, point: pointer.tip };

/**
 * The arrow at 16 px, in whole px, in the bot's arrow's box with its point
 * where that one's is: there the rounded arrow's tail and notch would blur
 * into a triangle.
 */
const smallArrow: PointerArrow = {
  path: "M5 3L30 28L17.5 28L5 34.25Z",
  box: pointer.box,
  point: pointer.tip,
};

/**
 * J3 Browser's icon: the brand mark with a bot's pointer over it, the arrow
 * every bot drives a page with, standing in the lower right where the 3's
 * lower bowl rounds off. J3 Browser is where the operator's bots browse beside
 * them. Each drawing puts the arrow as far into the plate's corner as it
 * goes, and the letters, at each size's weight and light, as large as they
 * stay clear of its cut and move up and to the left as little as they can.
 * Up to 24 px the arrow has no white edge, which would leave it little
 * color, and at 16 px it is drawn in whole px, as the rounded arrow would
 * blur into a triangle there.
 */
export const browserIconArt: IconArt = {
  ...iconArt,
  drawings: [
    {
      from: 16,
      weight: 14.5,
      fit: 0.86,
      drop: -13,
      across: -13.5,
      light: 9.6,
      bright: true,
      glow: false,
      plate: "flat",
      // A pointer of whole px, 4 wide and 5 tall: its point, its slant and
      // the step under it, as a pointer drawn in px has them.
      pointer: {
        arrow: smallArrow,
        tip: { x: 68.75, y: 62.5 },
        span: 32,
        edge: 0,
        cut: 6.25,
      },
    },
    {
      from: 24,
      weight: 13,
      fit: 0.97,
      drop: -11,
      across: -12.5,
      light: 8.6,
      bright: true,
      glow: false,
      plate: "flat",
      pointer: { arrow: botArrow, tip: { x: 71.75, y: 63 }, span: 44, edge: 0, cut: 4.2 },
    },
    {
      from: 32,
      weight: 12,
      fit: 0.93,
      drop: -12.5,
      across: -12.5,
      light: 8,
      bright: true,
      glow: false,
      plate: "flat",
      pointer: { arrow: botArrow, tip: { x: 71, y: 62.5 }, span: 42, edge: 3.125, cut: 3.125 },
    },
    {
      from: 48,
      weight: 11,
      fit: 0.9,
      drop: -6.5,
      across: -12,
      light: 7.2,
      bright: false,
      glow: false,
      plate: "shaded",
      pointer: { arrow: botArrow, tip: { x: 72, y: 64.25 }, span: 40, edge: 2.08, cut: 3.92 },
    },
    {
      from: 64,
      weight: 10.5,
      fit: 0.86,
      drop: -5,
      across: -9,
      light: 7.2,
      bright: false,
      glow: true,
      plate: "shaded",
      pointer: { arrow: botArrow, tip: { x: 73, y: 65.75 }, span: 38, edge: 2.4, cut: 3.6 },
    },
  ],
};
