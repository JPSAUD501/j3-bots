// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * How the J3 Browser's chrome moves: its tab strip, its toolbar, its menus
 * and its bubbles move as desktop Chrome's do, quick and plain, where the rest
 * of the app rides its springs (decision 0172). Every number is Chromium's
 * own, **Read** in its source at commit ed8c3938660e; the reasoning is in
 * docs/design/design-language.md#the-browsers-chrome.
 */

/** A cubic Bézier easing's control points: x1, y1, x2, y2. */
export type BrowserCurve = readonly [number, number, number, number];

/** The `gfx::Tween` curves the chrome moves on, as the cubic Béziers they are. */
export const browserCurves = {
  /** `EASE_OUT`, 1 − (1 − t)², which this Bézier draws exactly: tabs moving, a tab's hover coming. */
  out: [1 / 3, 2 / 3, 2 / 3, 1],
  /** `EASE_IN`, t²: a tab's hover going, a site's icon growing out of the throbber. */
  in: [1 / 3, 0, 2 / 3, 1 / 3],
  /** `FAST_OUT_SLOW_IN`: the hover card's fade and slide, and the throbber's arc. */
  standard: [0.4, 0, 0.2, 1],
} as const satisfies Record<string, BrowserCurve>;

/** `curve` as a CSS easing. */
export const browserEasing = (curve: BrowserCurve): string =>
  `cubic-bezier(${curve.map((point) => Number(point.toFixed(4))).join(", ")})`;

/** Times in ms. */
export const browserMotion = {
  /**
   * A tab or a group's chip going to its place or width, opening from
   * nothing or closing to nothing, on `out` (`TabContainer::AnimateViewTo`,
   * `BoundsAnimator`). A new target starts again from where it is drawn.
   */
  move: 200,
  /** A tab's hover background: in on `out`, out on `in` (`GlowHoverController`). */
  tabHover: 200,
  /** A button's hover highlight, in and out (`InkDropImpl`). */
  ink: 250,
  /** A button's pressed fill shows at once and fades this long after the press (`FloodFillInkDropRipple`). */
  inkRelease: 300,
  /** A site's icon growing out of the throbber once its page has loaded, on `in` (`TabIcon`). */
  iconGrow: 250,
} as const;

/**
 * The card a tab shows under the pointer (`TabHoverCardController`). It
 * waits `delay` for the widest tab of the strip, fades in and out on
 * `standard`, slides from tab to tab while it shows, and comes back at once
 * when the pointer returns within `soonAfter` of its going.
 */
export const browserHoverCard = {
  fadeIn: 200,
  fadeOut: 150,
  slide: 200,
  soonAfter: 300,
  /** How long the pointer rests before the first card: from `least`, over tabs at their narrowest, to `most`. */
  delay: { least: 300, most: 800, widest: 500 },
} as const;

/**
 * How long the pointer rests on a tab before its first card shows, by the
 * widest tab of the strip: `least` for tabs as narrow as a pinned one,
 * rising on a log scale to `most` at a tab's full width, and `widest` more
 * there, since a full tab says most of what a card would.
 */
export const hoverCardDelay = (widest: number, narrowest: number, full: number): number => {
  const { least, most, widest: more } = browserHoverCard.delay;
  if (widest <= narrowest) return least;
  const share = Math.log(widest - narrowest + 1) / Math.log(full - narrowest + 1);
  return Math.round(share * (most - least) + least + (widest >= full ? more : 0));
};

/**
 * The throbber a loading tab shows in place of its icon (`gfx::PaintThrobberSpinning`):
 * an arc in the accent color that grows to 270° and shrinks again every
 * 2/3 s on `standard`, while the whole turns once every 1568 ms.
 */
export const browserThrobber = {
  turn: 1568,
  arc: 2000 / 3,
  longest: 270,
  shortest: 5,
  /** The arc's stroke, in px. */
  stroke: 2,
} as const;

/** Where a cubic Bézier through (0, 0) and (1, 1) is at `x`, found by Newton's method, then halving. */
export function browserCurveAt(curve: BrowserCurve, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const [x1, y1, x2, y2] = curve;
  const along = (t: number, a: number, b: number) =>
    3 * a * t * (1 - t) ** 2 + 3 * b * t * t * (1 - t) + t ** 3;
  const slope = (t: number, a: number, b: number) =>
    3 * a * (1 - t) ** 2 + 6 * (b - a) * t * (1 - t) + 3 * (1 - b) * t * t;
  let t = x;
  for (let step = 0; step < 8; step++) {
    const off = along(t, x1, x2) - x;
    if (Math.abs(off) < 1e-6) return along(t, y1, y2);
    const d = slope(t, x1, x2);
    if (Math.abs(d) < 1e-6) break;
    t -= off / d;
  }
  let low = 0;
  let high = 1;
  t = x;
  while (high - low > 1e-6) {
    if (along(t, x1, x2) < x) low = t;
    else high = t;
    t = (low + high) / 2;
  }
  return along(t, y1, y2);
}

/** The throbber's arc: where it starts and how far it sweeps, in degrees clockwise from 3 o'clock. */
export interface ThrobberArc {
  readonly start: number;
  readonly sweep: number;
}

/**
 * The throbber's arc `elapsed` ms after the tab started to load. It starts
 * short, at the point of the cycle where the arc is least, as Chrome's tab
 * does (`PaintThrobberSpinningWithSweepEasedIn`).
 */
export function throbberArc(elapsed: number): ThrobberArc {
  const { turn, arc, longest, shortest } = browserThrobber;
  let start = 270 + Math.round((elapsed / turn) * 360);
  const cycle = elapsed / arc + 1;
  const frame = Math.floor(cycle);
  let sweep = longest * browserCurveAt(browserCurves.standard, cycle - frame);
  if (frame % 2 === 0) sweep -= longest;
  if (sweep >= 0 && sweep < shortest) {
    start -= shortest - sweep;
    sweep = shortest;
  } else if (sweep <= 0 && sweep > -shortest) {
    start += -shortest - sweep;
    sweep = -shortest;
  }
  start += (Math.floor(frame / 2) % 4) * longest;
  return { start, sweep };
}
