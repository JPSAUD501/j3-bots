// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vite-plus/test";
import {
  browserCurveAt,
  browserCurves,
  browserThrobber,
  hoverCardDelay,
  throbberArc,
} from "./browserMotion.ts";

describe("browserCurveAt", () => {
  it("draws Chromium's EASE_OUT and EASE_IN exactly", () => {
    for (let x = 0; x <= 1; x += 0.05) {
      expect(browserCurveAt(browserCurves.out, x)).toBeCloseTo(1 - (1 - x) ** 2, 4);
      expect(browserCurveAt(browserCurves.in, x)).toBeCloseTo(x ** 2, 4);
    }
  });

  it("runs from 0 to 1 without going back", () => {
    let last = 0;
    for (let x = 0; x <= 1.0001; x += 0.01) {
      const y = browserCurveAt(browserCurves.standard, x);
      expect(y).toBeGreaterThanOrEqual(last - 1e-9);
      last = y;
    }
    expect(browserCurveAt(browserCurves.standard, 1)).toBe(1);
  });
});

describe("throbberArc", () => {
  it("starts short, as a tab that just began to load", () => {
    expect(Math.abs(throbberArc(0).sweep)).toBe(browserThrobber.shortest);
  });

  it("never sweeps less than the shortest arc or more than the longest", () => {
    for (let ms = 0; ms < 6000; ms += 7) {
      const { sweep } = throbberArc(ms);
      expect(Math.abs(sweep)).toBeGreaterThanOrEqual(browserThrobber.shortest);
      expect(Math.abs(sweep)).toBeLessThanOrEqual(browserThrobber.longest);
    }
  });

  it("never jumps from one frame to the next", () => {
    // Both ends of the arc move continuously, a full turn aside, so a 60 Hz frame moves each a little.
    const ends = (ms: number) => {
      const { start, sweep } = throbberArc(ms);
      return [start, start + sweep]
        .map((angle) => ((angle % 360) + 360) % 360)
        .sort((a, b) => a - b);
    };
    const apart = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
    for (let ms = 0; ms < 6000; ms += 16) {
      const now = ends(ms);
      const next = ends(ms + 16);
      const moved = Math.min(
        apart(now[0] ?? 0, next[0] ?? 0) + apart(now[1] ?? 0, next[1] ?? 0),
        apart(now[0] ?? 0, next[1] ?? 0) + apart(now[1] ?? 0, next[0] ?? 0),
      );
      expect(moved).toBeLessThan(40);
    }
  });
});

describe("hoverCardDelay", () => {
  it("waits least over tabs at their narrowest and most over full tabs", () => {
    expect(hoverCardDelay(36, 36, 240)).toBe(300);
    expect(hoverCardDelay(240, 36, 240)).toBe(1300);
    const middle = hoverCardDelay(120, 36, 240);
    expect(middle).toBeGreaterThan(300);
    expect(middle).toBeLessThan(800);
  });
});
