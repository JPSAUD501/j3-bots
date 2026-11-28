// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserTabRef } from "@j3-bots/contracts";

// Where each tab of a strip sits and how wide it is, as numbers the strip's
// motion travels to. Tabs share the room the strip has, up to a browser's
// usual width; with many they shrink to their icon, then the strip scrolls,
// so every tab stays one click away. Only a strip too narrow for a handful
// of icons lists the others in a menu.

/** A pinned tab, and the narrowest any tab gets: its icon alone. */
export const ICON_WIDTH = 36;
/** The widest a tab gets. */
export const WIDEST = 240;
/** Between two tabs. */
export const GAP = 2;
/** Below this many icons in view, the strip keeps the tab in front and lists the others. */
const FEWEST_IN_VIEW = 5;

export interface StripTab {
  readonly ref: BrowserTabRef;
  readonly pinned: boolean;
}

export interface Slot {
  readonly ref: BrowserTabRef;
  readonly x: number;
  readonly width: number;
}

/** A stretch of the strip. */
export interface Room {
  readonly x: number;
  readonly width: number;
}

export interface StripLayout {
  /** Every tab drawn, in order. */
  readonly slots: ReadonlyArray<Slot>;
  /** The room left open for a tab dragged in, when one is. */
  readonly gap: Room | null;
  /** From the first tab's start to the last tab's end. */
  readonly width: number;
  /** The tabs are wider together than the room: the strip scrolls. */
  readonly scrolls: boolean;
}

/**
 * The tabs laid out in `room` px. `frozen`, the width the tabs had as one
 * closed under the pointer, holds them at that width at most, so the next
 * one's close button comes under the pointer. `gap`: one more tab's room,
 * left open before the tab at that index, for one dragged in from the other window.
 */
export const layoutStrip = (
  tabs: ReadonlyArray<StripTab>,
  room: number,
  options: { readonly frozen?: number | null; readonly gap?: number | null } = {},
): StripLayout => {
  const gap = options.gap ?? null;
  const pinned = tabs.filter((tab) => tab.pinned).length;
  const others = tabs.length - pinned + (gap === null ? 0 : 1);
  const count = tabs.length + (gap === null ? 0 : 1);
  const spare = room - pinned * ICON_WIDTH - Math.max(0, count - 1) * GAP;
  const fair = Math.min(
    WIDEST,
    Math.max(ICON_WIDTH, Math.floor(others === 0 ? WIDEST : spare / others)),
  );
  const frozen = options.frozen ?? null;
  const width = frozen === null ? fair : Math.max(ICON_WIDTH, Math.min(fair, frozen));
  const slots: Array<Slot> = [];
  let gapAt: Room | null = null;
  let x = 0;
  for (let index = 0; index <= tabs.length; index += 1) {
    if (index === gap) {
      gapAt = { x, width };
      x += width + GAP;
    }
    const tab = tabs[index];
    if (tab === undefined) continue;
    const each = tab.pinned ? ICON_WIDTH : width;
    slots.push({ ref: tab.ref, x, width: each });
    x += each + GAP;
  }
  const total = Math.max(0, x - GAP);
  return { slots, width: total, scrolls: total > room + 0.5, gap: gapAt };
};

/** Whether `room` is too narrow to show the tabs as a strip, even as icons. */
export const listsTabs = (count: number, room: number) =>
  count > 1 && room < FEWEST_IN_VIEW * ICON_WIDTH + (FEWEST_IN_VIEW - 1) * GAP;

/**
 * Where among `tabs` a tab whose middle is at `x` goes, from 0, as the
 * others are laid out without it: after every tab whose middle it passed,
 * and within its own side of the pinned tabs.
 */
export const indexAt = (
  tabs: ReadonlyArray<StripTab>,
  slots: ReadonlyArray<Slot>,
  moving: StripTab,
  x: number,
) => {
  // The others close up where the moving tab was, so a tab held at either end
  // of the strip is past every tab, or before every one.
  let passed = 0;
  let start = 0;
  for (const slot of slots) {
    if (slot.ref === moving.ref) continue;
    if (start + slot.width / 2 < x) passed += 1;
    start += slot.width + GAP;
  }
  const pins = tabs.filter((tab) => tab.pinned && tab.ref !== moving.ref).length;
  return moving.pinned ? Math.min(passed, pins) : Math.max(passed, pins);
};

/** `order` with `ref` taken out and put at `index` among the rest. */
export const movedTo = <T extends { readonly ref: BrowserTabRef }>(
  order: ReadonlyArray<T>,
  ref: BrowserTabRef,
  index: number,
): ReadonlyArray<T> => {
  const moving = order.find((each) => each.ref === ref);
  if (moving === undefined) return order;
  const rest = order.filter((each) => each.ref !== ref);
  return [...rest.slice(0, index), moving, ...rest.slice(index)];
};
