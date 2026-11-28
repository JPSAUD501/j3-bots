// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vite-plus/test";
import { BrowserTabRef } from "@j3-bots/contracts";
import {
  GAP,
  ICON_WIDTH,
  indexAt,
  layoutStrip,
  listsTabs,
  type StripTab,
  WIDEST,
} from "./tabLayout";

const tabs = (count: number, pinned = 0): ReadonlyArray<StripTab> =>
  Array.from({ length: count }, (_, index) => ({
    ref: BrowserTabRef.make(`tab_${index}`),
    pinned: index < pinned,
  }));

describe("the tab strip's layout", () => {
  it("gives a few tabs a browser's usual width, and a pinned one its icon", () => {
    const { slots, scrolls } = layoutStrip(tabs(3, 1), 1000);
    expect(slots.map((slot) => slot.width)).toStrictEqual([ICON_WIDTH, WIDEST, WIDEST]);
    expect(slots.map((slot) => slot.x)).toStrictEqual([
      0,
      ICON_WIDTH + GAP,
      ICON_WIDTH + WIDEST + 2 * GAP,
    ]);
    expect(scrolls).toBe(false);
  });

  it("shares a panel's width among twelve tabs, every one in view", () => {
    const layout = layoutStrip(tabs(12), 650);
    expect(layout.scrolls).toBe(false);
    expect(layout.width).toBeLessThanOrEqual(650);
    expect(Math.min(...layout.slots.map((slot) => slot.width))).toBeGreaterThanOrEqual(ICON_WIDTH);
  });

  it("shrinks many tabs to their icons, then scrolls", () => {
    const layout = layoutStrip(tabs(30), 650);
    expect(layout.scrolls).toBe(true);
    expect(layout.slots.every((slot) => slot.width === ICON_WIDTH)).toBe(true);
  });

  it("holds the tabs at the width they had as one closed under the pointer", () => {
    const before = layoutStrip(tabs(6), 650);
    const width = before.slots[0]?.width ?? 0;
    const after = layoutStrip(tabs(5), 650, { frozen: width });
    expect(after.slots.every((slot) => slot.width === width)).toBe(true);
    // The tab after the closed one is where that one was.
    expect(after.slots[2]?.x).toBe(before.slots[2]?.x);
  });

  it("leaves room for a tab dragged in from the other window", () => {
    const layout = layoutStrip(tabs(3), 1000, { gap: 1 });
    expect(layout.gap).toStrictEqual({ x: WIDEST + GAP, width: WIDEST });
    expect(layout.slots[1]?.x).toBe(2 * (WIDEST + GAP));
  });

  it("lists the tabs only where not even a handful of icons fits", () => {
    expect(listsTabs(12, 400)).toBe(false);
    expect(listsTabs(12, 120)).toBe(true);
    expect(listsTabs(1, 120)).toBe(false);
  });
});

describe("where a dragged tab goes", () => {
  const strip = tabs(4, 1);
  const { slots } = layoutStrip(strip, 1000);
  const [pinned, first, , last] = strip;

  it("goes after every tab whose middle it passed", () => {
    if (first === undefined) throw new Error("no tab");
    expect(indexAt(strip, slots, first, 300)).toBe(2);
    expect(indexAt(strip, slots, first, 10_000)).toBe(3);
  });

  it("reaches either end of the strip, held as far as it goes", () => {
    const three = tabs(3);
    const layout = layoutStrip(three, 1000);
    const [start, , end] = three;
    if (start === undefined || end === undefined) throw new Error("no tab");
    // Held at the end, the moving tab's middle is where the last one's was.
    expect(indexAt(three, layout.slots, start, layout.width - WIDEST / 2)).toBe(2);
    expect(indexAt(three, layout.slots, end, WIDEST / 2)).toBe(0);
  });

  it("stays on its own side of the pinned tabs", () => {
    if (pinned === undefined || last === undefined) throw new Error("no tab");
    expect(indexAt(strip, slots, last, 0)).toBe(1);
    expect(indexAt(strip, slots, pinned, 10_000)).toBe(0);
  });
});
