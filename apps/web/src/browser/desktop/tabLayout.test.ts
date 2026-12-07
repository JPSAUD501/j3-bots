// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vite-plus/test";
import { BrowserTabRef } from "@j3-bots/contracts";
import {
  GAP,
  groupAfterMove,
  groupAt,
  groupIndexAt,
  groupMovedTo,
  ICON_WIDTH,
  indexAt,
  layoutStrip,
  listsTabs,
  type StripTab,
  tabStep,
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

describe("a strip with groups", () => {
  const ref = (name: string) => BrowserTabRef.make(`tab_${name}`);
  const chip = { ref: "group:trip", pinned: false, chip: 60 };
  const [a, b, c] = [ref("a"), ref("b"), ref("c")];

  it("puts a group's chip at its width before its tabs, which share what is left", () => {
    const layout = layoutStrip(
      [{ ref: a, pinned: false }, chip, { ref: b, pinned: false }, { ref: c, pinned: false }],
      60 + 3 * 100 + 3 * GAP,
    );
    expect(layout.slots.map((slot) => [slot.x, slot.width])).toStrictEqual([
      [0, 100],
      [100 + GAP, 60],
      [160 + 2 * GAP, 100],
      [260 + 3 * GAP, 100],
    ]);
  });

  it("draws a collapsed group as its chip alone, its tabs at no width and the room theirs no longer", () => {
    const layout = layoutStrip(
      [
        { ref: a, pinned: false },
        chip,
        { ref: b, pinned: false, folded: true },
        { ref: c, pinned: false, folded: true },
      ],
      1000,
    );
    expect(layout.slots.map((slot) => slot.width)).toStrictEqual([WIDEST, 60, 0, 0]);
    expect(layout.width).toBe(WIDEST + GAP + 60);
  });

  it("counts no chip as a tab passed, and passes a collapsed group's tabs with its chip", () => {
    const items = [
      { ref: a, pinned: false },
      chip,
      { ref: b, pinned: false, folded: true },
      { ref: c, pinned: false },
    ];
    const { slots } = layoutStrip(items, 1000);
    // Past the chip's end, the moving tab is past the collapsed group's tab too.
    expect(indexAt(items, slots, { ref: c, pinned: false }, WIDEST + GAP + 60 + GAP + 1)).toBe(2);
    // Short of the chip's middle, it is past the first tab alone.
    expect(indexAt(items, slots, { ref: c, pinned: false }, WIDEST + GAP + 10)).toBe(1);
  });
});

describe("where a group dragged by its chip goes", () => {
  const ref = (name: string) => BrowserTabRef.make(`tab_${name}`);
  const tab = (name: string, group: string | null = null, pinned = false) => ({
    ref: ref(name),
    pinned,
    group,
  });
  // A pinned tab, then a group of three, then the group dragged, of two.
  const order = [
    tab("pin", null, true),
    tab("w1", "work"),
    tab("w2", "work"),
    tab("w3", "work"),
    tab("t1", "trip"),
    tab("t2", "trip"),
  ];
  const items = [
    { ref: ref("pin"), pinned: true },
    { ref: "group:work", pinned: false, chip: 50 },
    ...["w1", "w2", "w3", "t1"].map((name) => ({ ref: ref(name), pinned: false })),
  ];
  const all = [
    ...items.slice(0, 5),
    { ref: "group:trip", pinned: false, chip: 50 },
    ...items.slice(5),
  ];
  const { slots } = layoutStrip([...all, { ref: ref("t2"), pinned: false }], 2000);
  const members = new Set<string>(["group:trip", ref("t1"), ref("t2")]);
  const middleOf = (name: string) => {
    const slot = slots.find((each) => each.ref === ref(name));
    return slot === undefined ? 0 : slot.x + slot.width / 2;
  };

  it("never goes before the pinned tabs", () => {
    expect(groupIndexAt(order, slots, members, 0)).toBe(1);
  });

  it("goes to the nearer end of another group it is let go inside", () => {
    // Just past w1's middle: nearer the group's start.
    expect(groupIndexAt(order, slots, members, middleOf("w1") + 1)).toBe(1);
    // Past w2's: nearer its end.
    expect(groupIndexAt(order, slots, members, middleOf("w2") + 1)).toBe(4);
  });

  it("moves the group's tabs together, in their order", () => {
    expect(groupMovedTo(order, "trip", 1).map((each) => each.ref)).toStrictEqual(
      ["pin", "t1", "t2", "w1", "w2", "w3"].map(ref),
    );
  });
});

describe("the group a link dropped between two tabs opens in", () => {
  const tab = (name: string, group: string | null) => ({
    ref: BrowserTabRef.make(`tab_${name}`),
    pinned: false,
    group,
  });
  const order = [tab("a", null), tab("b", "trip"), tab("c", "trip"), tab("d", null)];
  const open = () => false;

  it("is the group of the two tabs it falls between", () => {
    expect(groupAt(order, 2, open)).toBe("trip");
  });

  it("is none at a group's edge, at the strip's ends, or between a collapsed group's tabs", () => {
    expect(groupAt(order, 1, open)).toBeNull();
    expect(groupAt(order, 3, open)).toBeNull();
    expect(groupAt(order, 0, open)).toBeNull();
    expect(groupAt(order, 4, open)).toBeNull();
    expect(groupAt(order, 2, () => true)).toBeNull();
  });
});

describe("the group a dropped tab ends in", () => {
  const ref = (name: string) => BrowserTabRef.make(`tab_${name}`);
  const tab = (name: string, group: string | null, pinned = false) => ({
    ref: ref(name),
    pinned,
    group,
  });
  const open = () => false;

  it("joins the group it is dropped inside", () => {
    const order = [tab("a", "trip"), tab("moving", null), tab("b", "trip")];
    expect(groupAfterMove(order, ref("moving"), null, open)).toBe("trip");
  });

  it("stays in its group beside one of its tabs, and leaves it once past its edge", () => {
    expect(
      groupAfterMove(
        [tab("a", "trip"), tab("moving", "trip"), tab("b", null)],
        ref("moving"),
        "trip",
        open,
      ),
    ).toBe("trip");
    expect(
      groupAfterMove(
        [tab("a", "trip"), tab("b", null), tab("moving", "trip")],
        ref("moving"),
        "trip",
        open,
      ),
    ).toBeNull();
  });

  it("joins no group by touching its edge, nor a collapsed one, nor any while pinned", () => {
    expect(
      groupAfterMove([tab("a", "trip"), tab("moving", null)], ref("moving"), null, open),
    ).toBeNull();
    expect(
      groupAfterMove(
        [tab("a", "trip"), tab("moving", null), tab("b", "trip")],
        ref("moving"),
        null,
        () => true,
      ),
    ).toBeNull();
    expect(
      groupAfterMove(
        [tab("moving", null, true), tab("a", "trip"), tab("b", "trip")],
        ref("moving"),
        null,
        open,
      ),
    ).toBeNull();
  });
});

describe("Ctrl+Shift+PgUp and PgDn, as in Chrome", () => {
  const ref = (name: string) => BrowserTabRef.make(`tab_${name}`);
  const tab = (name: string, group: string | null, pinned = false) => ({
    ref: ref(name),
    pinned,
    group,
  });
  const open = () => false;

  it("moves a tab one place among tabs of no group, and never past the pinned ones", () => {
    const order = [tab("pin", null, true), tab("a", null), tab("b", null)];
    expect(tabStep(order, ref("b"), -1, open)).toStrictEqual({ index: 1, group: null });
    expect(tabStep(order, ref("a"), -1, open)).toBeNull();
    expect(tabStep(order, ref("b"), 1, open)).toBeNull();
  });

  it("first takes a tab at its group's edge out of the group, where it is", () => {
    const order = [tab("x", "trip"), tab("a", "trip"), tab("b", null)];
    expect(tabStep(order, ref("x"), -1, open)).toStrictEqual({ index: 0, group: null });
    expect(tabStep(order, ref("a"), 1, open)).toStrictEqual({ index: 1, group: null });
    expect(tabStep(order, ref("x"), 1, open)).toStrictEqual({ index: 1, group: "trip" });
  });

  it("puts a tab beside an open group in it, where it is", () => {
    const order = [tab("b", null), tab("a", "trip")];
    expect(tabStep(order, ref("b"), 1, open)).toStrictEqual({ index: 0, group: "trip" });
  });

  it("steps past a collapsed group whole", () => {
    const order = [tab("a", "work"), tab("c", "home"), tab("d", "home"), tab("b", null)];
    const home = (group: string) => group === "home";
    expect(tabStep(order, ref("b"), -1, home)).toStrictEqual({ index: 1, group: null });
    const forward = [tab("b", null), tab("c", "home"), tab("d", "home")];
    expect(tabStep(forward, ref("b"), 1, home)).toStrictEqual({ index: 2, group: null });
  });
});
