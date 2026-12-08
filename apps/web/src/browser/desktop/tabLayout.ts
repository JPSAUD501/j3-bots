// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserTabRef } from "@j3-bots/contracts";
import type { TabGroupId } from "@j3-bots/desktop-bridge";

// Where each tab of a strip sits and how wide it is, as numbers the strip's
// motion travels to. Tabs share the room the strip has, up to a browser's
// usual width; with many they shrink to their icon, then the strip scrolls,
// so every tab stays one click away. Only a strip too narrow for a handful
// of icons lists the others in a menu. A group's chip comes before its tabs
// at the width of its name, and the tabs of a collapsed group take none.

/** A pinned tab, and the narrowest any tab gets: its icon alone. */
export const ICON_WIDTH = 36;
/** The widest a tab gets. */
export const WIDEST = 240;
/** Between two tabs. */
export const GAP = 2;
/** Below this many icons in view, the strip keeps the tab in front and lists the others. */
const FEWEST_IN_VIEW = 5;

/** What the strip lays out: a tab, or a group's chip (`chip`, its width). */
export interface StripTab {
  readonly ref: string;
  readonly pinned: boolean;
  /** A group's chip, this wide, in place of a tab. */
  readonly chip?: number;
  /** A tab of a collapsed group: at no width, with no gap after it. */
  readonly folded?: boolean;
}

export interface Slot {
  readonly ref: string;
  readonly x: number;
  readonly width: number;
  readonly chip: boolean;
  readonly folded: boolean;
}

/** A stretch of the strip. */
export interface Room {
  readonly x: number;
  readonly width: number;
}

export interface StripLayout {
  /** Every tab drawn, in order. */
  readonly slots: ReadonlyArray<Slot>;
  /** From the first tab's start to the last tab's end. */
  readonly width: number;
  /** The tabs are wider together than the room: the strip scrolls. */
  readonly scrolls: boolean;
}

/**
 * The tabs laid out in `room` px. `frozen`, the width the tabs had as one
 * closed under the pointer, holds them at that width at most, so the next
 * one's close button comes under the pointer.
 */
export const layoutStrip = (
  tabs: ReadonlyArray<StripTab>,
  room: number,
  options: { readonly frozen?: number | null } = {},
): StripLayout => {
  const shown = tabs.filter((tab) => tab.folded !== true);
  const fixed = shown.reduce((sum, tab) => sum + (tab.chip ?? (tab.pinned ? ICON_WIDTH : 0)), 0);
  const others = shown.filter((tab) => !tab.pinned && tab.chip === undefined).length;
  const spare = room - fixed - Math.max(0, shown.length - 1) * GAP;
  const fair = Math.min(
    WIDEST,
    Math.max(ICON_WIDTH, Math.floor(others === 0 ? WIDEST : spare / others)),
  );
  const frozen = options.frozen ?? null;
  const width = frozen === null ? fair : Math.max(ICON_WIDTH, Math.min(fair, frozen));
  const slots: Array<Slot> = [];
  let x = 0;
  for (const tab of tabs) {
    const chip = tab.chip !== undefined;
    if (tab.folded === true) {
      slots.push({ ref: tab.ref, x, width: 0, chip, folded: true });
      continue;
    }
    const each = tab.chip ?? (tab.pinned ? ICON_WIDTH : width);
    slots.push({ ref: tab.ref, x, width: each, chip, folded: false });
    x += each + GAP;
  }
  const total = Math.max(0, x - GAP);
  return { slots, width: total, scrolls: total > room + 0.5 };
};

/** Whether `room` is too narrow to show the tabs as a strip, even as icons. */
export const listsTabs = (count: number, room: number) =>
  count > 1 && room < FEWEST_IN_VIEW * ICON_WIDTH + (FEWEST_IN_VIEW - 1) * GAP;

/**
 * Where among `tabs` a tab whose middle is at `x` goes, from 0, as the
 * others are laid out without it: after every tab whose middle it passed,
 * and within its own side of the pinned tabs. A chip in `slots` takes room
 * and is no tab; a collapsed group's tabs are passed with the end of its chip.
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
    if (!slot.chip && start + slot.width / 2 < x) passed += 1;
    if (!slot.folded) start += slot.width + GAP;
  }
  const pins = tabs.filter((tab) => tab.pinned && tab.ref !== moving.ref).length;
  return moving.pinned ? Math.min(passed, pins) : Math.max(passed, pins);
};

/** A tab as a group's edge sees it. */
interface Grouped {
  readonly ref: BrowserTabRef;
  readonly pinned: boolean;
  readonly group: TabGroupId | null;
}

/**
 * The group a new tab opened at `index` of `order` joins, as in Chrome's
 * `InsertWebContentsAtImpl` (Read in `tab_strip_model.cc` at d0ae6680):
 * between two tabs of one group, that group, unless it is collapsed; else
 * none. Out of it, the strip would keep the group's tabs together and put
 * the new one after them all, away from where it was asked.
 */
export const groupAt = (
  order: ReadonlyArray<Grouped>,
  index: number,
  collapsed: (group: TabGroupId) => boolean,
): TabGroupId | null => {
  const before = order[index - 1]?.group ?? null;
  return before !== null && before === (order[index]?.group ?? null) && !collapsed(before)
    ? before
    : null;
};

/**
 * The group a tab dropped at its place in `order` ends in, as in Chrome:
 * between two tabs of one group, that group, unless it is collapsed; still
 * beside a tab of the group it was in, that one; else none. A pinned tab is
 * in none.
 */
export const groupAfterMove = (
  order: ReadonlyArray<Grouped>,
  ref: BrowserTabRef,
  was: TabGroupId | null,
  collapsed: (group: TabGroupId) => boolean,
): TabGroupId | null => {
  const index = order.findIndex((each) => each.ref === ref);
  if (index === -1 || order[index]?.pinned === true) return null;
  const before = order[index - 1]?.group ?? null;
  const after = order[index + 1]?.group ?? null;
  if (before !== null && before === after) return collapsed(before) ? null : before;
  return was !== null && (before === was || after === was) ? was : null;
};

/**
 * Where Ctrl+Shift+PgUp (`step` −1) or Ctrl+Shift+PgDn (1) takes `ref` in
 * `order`, and the group it ends in, as Chrome's `MoveTabRelative` does (Read
 * in Chromium's `tab_strip_model.cc` at 1e4f04e4): a tab at its group's edge
 * first leaves the group where it is; one beside a group it is not in joins
 * it where it is, or, the group collapsed, steps past all of it; a tab never
 * crosses the line between the pinned tabs and the others. Null when the tab
 * stays as it is.
 */
export const tabStep = (
  order: ReadonlyArray<Grouped>,
  ref: BrowserTabRef,
  step: -1 | 1,
  collapsed: (group: TabGroupId) => boolean,
): { readonly index: number; readonly group: TabGroupId | null } | null => {
  const at = order.findIndex((each) => each.ref === ref);
  const tab = order[at];
  if (tab === undefined) return null;
  const neighbor = order[at + step];
  const crosses = neighbor !== undefined && neighbor.pinned === tab.pinned;
  const toward = crosses ? neighbor.group : null;
  const moved = (index: number, group: TabGroupId | null) =>
    index === at && group === tab.group ? null : { index, group };
  if (toward === tab.group) return moved(crosses ? at + step : at, toward);
  if (tab.group !== null || toward === null) return moved(at, null);
  if (!collapsed(toward)) return moved(at, toward);
  const members = order.flatMap((each, index) => (each.group === toward ? [index] : []));
  return moved((step > 0 ? members.at(-1) : members[0]) ?? at, null);
};

/**
 * Where a group dragged whole by its chip goes among the tabs of `order`
 * not in it, its chip's start at `x`, as the others are laid out without it
 * (`slots`; `members`, its chip and its tabs, are passed over): after every
 * tab whose middle its start passed, after the pinned tabs, and never
 * between two tabs of another group, but at that group's nearer end. A group
 * is wider than a tab: by its start, it reaches either end of the strip, and
 * moves on past a tab as its leading edge passes that tab's middle.
 */
export const groupIndexAt = (
  order: ReadonlyArray<Grouped>,
  slots: ReadonlyArray<Slot>,
  members: ReadonlySet<string>,
  x: number,
) => {
  let passed = 0;
  let start = 0;
  for (const slot of slots) {
    if (members.has(slot.ref)) continue;
    if (!slot.chip && start + slot.width / 2 < x) passed += 1;
    if (!slot.folded) start += slot.width + GAP;
  }
  const rest = order.filter((tab) => !members.has(tab.ref));
  const at = Math.max(passed, rest.filter((tab) => tab.pinned).length);
  const split = rest[at - 1]?.group ?? null;
  if (split === null || rest[at]?.group !== split) return at;
  const first = rest.findIndex((tab) => tab.group === split);
  const end = rest.findLastIndex((tab) => tab.group === split) + 1;
  return at - first <= end - at ? first : end;
};

/** `order` with the tabs `moving` picks taken out and put together, in their order, at `index` among the rest. */
export const movedTogether = <T>(
  order: ReadonlyArray<T>,
  moving: (tab: T) => boolean,
  index: number,
): ReadonlyArray<T> => {
  const rest = order.filter((tab) => !moving(tab));
  return [...rest.slice(0, index), ...order.filter(moving), ...rest.slice(index)];
};

/** `order` with the tabs of `group` taken out and put together, in their order, at `index` among the rest. */
export const groupMovedTo = <T extends Grouped>(
  order: ReadonlyArray<T>,
  group: TabGroupId,
  index: number,
): ReadonlyArray<T> => movedTogether(order, (tab) => tab.group === group, index);

/** `order` with `ref` taken out and put at `index` among the rest. */
export const movedTo = <T extends { readonly ref: string }>(
  order: ReadonlyArray<T>,
  ref: string,
  index: number,
): ReadonlyArray<T> => {
  const moving = order.find((each) => each.ref === ref);
  if (moving === undefined) return order;
  const rest = order.filter((each) => each.ref !== ref);
  return [...rest.slice(0, index), moving, ...rest.slice(index)];
};

/**
 * `order` with the tabs selected with `ref` beside it, as the browser puts
 * them once it is let go: `selected` in the strip's order before the drag,
 * those before `ref` just before it, the others just after.
 */
export const gatheredAround = <T extends { readonly ref: string }>(
  order: ReadonlyArray<T>,
  ref: string,
  selected: ReadonlyArray<string>,
): ReadonlyArray<T> => {
  const place = selected.indexOf(ref);
  if (place === -1) return order;
  const byRef = new Map(order.map((each) => [each.ref, each]));
  const pick = (refs: ReadonlyArray<string>) => refs.flatMap((each) => byRef.get(each) ?? []);
  const moving = new Set(selected.filter((each) => each !== ref));
  const rest = order.filter((each) => !moving.has(each.ref));
  const at = rest.findIndex((each) => each.ref === ref);
  return [
    ...rest.slice(0, at),
    ...pick(selected.slice(0, place)),
    ...rest.slice(at, at + 1),
    ...pick(selected.slice(place + 1)),
    ...rest.slice(at + 1),
  ];
};
