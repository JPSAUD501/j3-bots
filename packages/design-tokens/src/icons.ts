// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The icon scale, in px on a pointer screen and dp on a touch screen. An icon
 * takes the step of the text it stands beside:
 *
 * - `2xs`: a mark inside a small disc or box, such as a checkbox's check.
 * - `xs`: beside `2xs` text, such as a time or a status.
 * - `sm`: beside `xs` and `sm` text, such as a card's lines or a chip.
 * - `md`: beside `base` text, such as a menu row or a button's label.
 * - `lg`: alone in a round button, a header's Back and actions included.
 * - `xl`: the mark of an empty or failed state.
 * - `2xl`: a large mark standing in for a picture, such as an extension's.
 *
 * docs/design/design-language.md has the reasoning.
 */
export const iconSizes = {
  "2xs": 10,
  xs: 12,
  sm: 14,
  md: 16,
  lg: 20,
  xl: 24,
  "2xl": 32,
} as const;

export type IconSize = keyof typeof iconSizes;

/**
 * The width of an icon's line at each step, in px, whatever the size it is
 * drawn at. An icon drawn smaller does not thin out and one drawn larger does
 * not grow heavy: the line weighs about what a stem of the text beside it
 * does.
 */
export const iconStrokes = {
  "2xs": 1.5,
  xs: 1.25,
  sm: 1.5,
  md: 1.5,
  lg: 1.75,
  xl: 1.75,
  "2xl": 2,
} as const satisfies Record<IconSize, number>;

/** How far an icon is moved to look centred, in units of Lucide's 24-unit box: right and down. */
export type IconShift = readonly [x: number, y: number];

/**
 * The icons that look off centre when their box is centred, and how far each
 * is moved, by its Lucide name. A glyph whose weight sits to one side, as a
 * chevron's open arms or Share's two circles on one side, looks shifted that
 * way. The rule: the point halfway between the centre of a glyph's box and
 * the centre of its filled silhouette (the area its convex hull encloses)
 * goes to the middle of the box, rounded to half a unit; a glyph is listed
 * when that moves it at least half a unit. Measured from Lucide 0.564's
 * drawings, every one this repository draws, at the default line; Lucide
 * already places Play this way, so it needs none. At 20 px half a unit is
 * 0.4 px. The `Icon` of each platform applies the shift, so a control never
 * nudges its icon itself.
 */
export const iconShifts: ReadonlyMap<string, IconShift> = new Map<string, IconShift>([
  ["Bike", [0, -1.5]],
  ["Briefcase", [0, 0.5]],
  ["Car", [0, -1]],
  ["ChartColumn", [0.5, -0.5]],
  ["Check", [0, 0.5]],
  ["ChevronDown", [0, 0.5]],
  ["ChevronLeft", [-0.5, 0]],
  ["ChevronRight", [0.5, 0]],
  ["ChevronsRight", [0.5, 0]],
  ["ChevronUp", [0, -0.5]],
  ["CornerDownRight", [0.5, 0]],
  ["Download", [0, -1]],
  ["FileInput", [1, 0]],
  ["Laptop", [0, -0.5]],
  ["ListPlus", [0.5, 0]],
  ["Lock", [0, -0.5]],
  ["MonitorSmartphone", [0, -0.5]],
  ["Music", [-0.5, 0]],
  ["NotebookText", [1, 0]],
  ["PencilLine", [-1, -1]],
  ["Plug", [0, 0.5]],
  ["PlugZap", [1, -1]],
  ["Reply", [0, -1]],
  ["Share2", [-1, 0]],
  ["Terminal", [1, -1]],
  ["TriangleAlert", [0, -1]],
  ["User", [0, -0.5]],
  ["UserRound", [0, -0.5]],
  ["UserRoundCheck", [0, -1]],
]);

/**
 * The `viewBox` that draws a glyph named `name`: Lucide's own box, moved by
 * the glyph's shift when it has one. Moving the box rather than the element
 * keeps the shift in the drawing's own units, at every size, and leaves the
 * element's transforms (a mirrored chevron, a spin) to the caller. Always a
 * box, since a `viewBox` given to a Lucide icon replaces its default.
 */
export const iconViewBox = (name: string | undefined): string => {
  const shift = name === undefined ? undefined : iconShifts.get(name);
  return shift === undefined ? "0 0 24 24" : `${-shift[0]} ${-shift[1]} 24 24`;
};

/** A stroke through `points`: its path, and its length, to draw it in by its dash. */
const stroke = (points: ReadonlyArray<readonly [number, number]>) => ({
  d: `M${points.map(([x, y]) => `${x} ${y}`).join(" ")}`,
  length: points.reduce((sum, [x, y], i) => {
    const previous = points[i - 1];
    return previous === undefined ? sum : sum + Math.hypot(x - previous[0], y - previous[1]);
  }, 0),
});

/**
 * The ticks at the end of the operator's message (decision 0182), drawn on a
 * 16 × 12 grid with round ends, as wide a line as the text beside them: a
 * clock while the device sends it, one tick, then a second tick tucked under
 * the first's long stroke, as a messaging app draws them. Received and read
 * differ in strength, not shape: the ticks are the ink of what they sit on,
 * at `tickMutedOpacity` until read and at full strength then.
 */
export const deliveryTicksArt = {
  width: 16,
  height: 12,
  stroke: 1.5,
  clock: { cx: 8, cy: 6, r: 4.75, hands: "M8 3.6V6l1.7 1.1" },
  first: stroke([
    [1.25, 6.25],
    [4.25, 9.25],
    [10.25, 2.5],
  ]),
  /** Its short stroke starts clear of the first tick's long one, tucked under it. */
  second: stroke([
    [7.5, 8],
    [8.75, 9.25],
    [14.75, 2.5],
  ]),
} as const;

/** How strong the ticks are before every recipient's bot read the message. */
export const tickMutedOpacity = 0.55;
