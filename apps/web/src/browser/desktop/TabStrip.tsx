// SPDX-License-Identifier: AGPL-3.0-or-later
import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import type { BrowserTabRef } from "@j3-bots/contracts";
import { groupFaces } from "@j3-bots/client-runtime/presentation";
import {
  type BrowserTabDragOver,
  type BrowserWindowId,
  type DesktopBrowserCommand,
  type DesktopBrowserTab,
  type DesktopClosed,
  type DesktopTabGroup,
  TAB_STRIP_MAGNETISM,
  type TabGroupId,
} from "@j3-bots/desktop-bridge";
import { browserHoverCard, hoverCardDelay } from "@j3-bots/design-tokens";
import { FileXIcon, PlusIcon, Volume2Icon, VolumeXIcon, XIcon } from "lucide-react";
import {
  type DragEvent as ReactDragEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useI18n } from "../../app/context";
import { MenuItem } from "../../components/ui/menu";
import { cn } from "../../lib/cn";
import { usePageNamer } from "./internal/InternalPage";
import { reducedMotion } from "../../lib/motion";
import type { DesktopBrowserBridge } from "../../live/desktop";
import { type BarPresence, ListedTabIcon, TabBadge, type TabFace } from "./presence/bar";
import { InUse, useInUse } from "./permissions/InUse";
import { droppedInput, dropsInto, opensDropped } from "./drop";
import { onMac, popup } from "./controls";
import { tabName } from "./state";
import { TabIcon } from "./TabIcon";
import { stripMotion } from "./stripMotion";
import {
  GAP,
  gatheredAround,
  ICON_WIDTH,
  groupAfterMove,
  groupIndexAt,
  groupMovedTo,
  groupAt,
  indexAt,
  layoutStrip,
  listsTabs,
  movedTo,
  movedTogether,
  type Room,
  type Slot,
  type StripTab,
  WIDEST,
} from "./tabLayout";
import type { GroupSaving } from "./savedGroups";
import { ChipMeasure, GroupChip, GroupEditor, groupTint, useGroupName } from "./TabGroups";
import { TabPreview } from "./TabPreview";
import { TabSearch } from "./TabSearch";
import { Icon } from "../../components/ui/icon";

// The browser's tabs, as a browser shows them: the site's icon, with the
// badge of the bot on the tab on it, the title, the sound a page plays and
// the close button. They share the strip's width, shrink to their icons when
// there are many, and then the strip scrolls. A tab is dragged to another place in the
// strip; dragged off it, with the tabs selected with it, or a group by its chip, it
// leaves for a window of its own that follows the pointer, and over another window's
// strip it goes in there, where the pointer holds it, the others making room, until
// it is let go or dragged out again (decision 0142). Its own menu
// opens on a right-click. Pinned tabs come first, as their icon alone. In a window that fills the screen
// the tabs reach its top edge, so a press there still finds one, as in Chrome. A
// group's tabs sit together after its chip, over a line in its color that starts
// under the chip and, the group collapsed, stays under the chip alone; a tab
// dragged between two of them joins it, and one dragged past its edge leaves it. A link
// or text dropped on a tab opens in it, and dropped elsewhere on the strip, in a new tab.

/** How far in from a chip's edges its group's line starts, and ends while the group is collapsed. */
const LINE_INSET = 4;

/** How far the pointer goes before a press on a tab becomes a drag. */
const DRAG_START = 5;
/** How long the strip draws an order it asked for before the browser's own comes back. */
const ASKED_ORDER_MS = 1000;

/** At these widths and up, a tab shows its title; its close button too, but on the tab in front. */
const TITLE_FROM = 64;
const CLOSE_FROM = 96;

/** A tab no longer in the strip, drawn closing where it was: before `before`, or last. */
interface Leaving {
  readonly tab: DesktopBrowserTab;
  readonly before: BrowserTabRef | null;
}

/** The order the person asked for by a drag, and the group the dragged tab ends in. */
interface Asked {
  readonly order: ReadonlyArray<BrowserTabRef>;
  readonly tab: BrowserTabRef;
  readonly group: TabGroupId | null;
}

/** What the strip lays out for a group's chip, and the line under its tabs: never a tab's ref. */
const chipKey = (group: TabGroupId) => `group:${group}`;
const lineKey = (group: TabGroupId) => `line:${group}`;

/**
 * What the strip lays out for `tabs` in order: each group's chip before its
 * first tab, at its measured width, and a collapsed group's tabs folded.
 */
const itemsOf = (
  tabs: ReadonlyArray<DesktopBrowserTab>,
  groups: ReadonlyMap<TabGroupId, DesktopTabGroup>,
  widths: ReadonlyMap<string, number>,
): ReadonlyArray<StripTab> => {
  const items: Array<StripTab> = [];
  let last: TabGroupId | null = null;
  for (const tab of tabs) {
    const group = tab.group === null ? undefined : groups.get(tab.group);
    if (group !== undefined && group.id !== last) {
      items.push({ ref: chipKey(group.id), pinned: false, chip: widths.get(group.id) ?? 24 });
    }
    last = group?.id ?? null;
    items.push({ ref: tab.ref, pinned: tab.pinned, folded: group?.collapsed === true });
  }
  return items;
};

/** A press on a tab, and the drag it may become. */
interface Press {
  readonly pointer: number;
  readonly ref: BrowserTabRef;
  /** The strip, which holds the pointer while the tab is dragged, wherever it goes. */
  readonly element: HTMLElement;
  readonly start: { readonly x: number; readonly y: number };
  /** Where in the tab it was taken, in px from its start. */
  readonly grab: number;
  /** Where it stood in the strip. */
  readonly from: number;
  dragging: boolean;
  /**
   * Dragged off the strip: the main process takes it on from here, told where
   * the pointer is (`dragTab`), and `anchor` is where in a window the tab goes
   * in the pointer stays.
   */
  away: boolean;
  anchor: { readonly x: number; readonly y: number };
  /** Where the pointer was last, in the page. */
  last: { readonly x: number; readonly y: number };
  index: number;
  /** Where the tab's start is drawn, in px from the strip's start. */
  x: number;
  /** Pressed among other tabs selected, which a drag takes along and a click leaves. */
  readonly among: boolean;
  /**
   * A group's chip pressed: the group is dragged whole, along the strip only,
   * with `ref` its first tab; `from` and `index` count the other tabs.
   */
  readonly group: TabGroupId | null;
}

/** A drag the main process carries over the strip, and where what it holds starts, once drawn here. */
interface Carry {
  readonly over: NonNullable<BrowserTabDragOver>;
  x: number | null;
}

/** Where what a carried drag holds goes, as the strip draws it. */
type Placed =
  | {
      readonly _tag: "tab";
      readonly ref: BrowserTabRef;
      readonly index: number;
      readonly group: TabGroupId | null;
    }
  | {
      readonly _tag: "group";
      readonly ref: BrowserTabRef;
      readonly group: TabGroupId;
      readonly index: number;
    }
  | {
      readonly _tag: "tabs";
      readonly ref: BrowserTabRef;
      readonly refs: ReadonlyArray<BrowserTabRef>;
      readonly index: number;
    };

export function TabStrip({
  bridge,
  tabs,
  everyTab = tabs,
  front,
  selected = [],
  here,
  reachesTop = false,
  groups,
  presence,
  command,
  onNewTab,
  onCover,
  searching,
  onSearching,
  closed = [],
  saving,
}: {
  readonly bridge: DesktopBrowserBridge;
  /** The window's tabs, in order. */
  readonly tabs: ReadonlyArray<DesktopBrowserTab>;
  /** Every window's tabs, which the tab search finds. */
  readonly everyTab?: ReadonlyArray<DesktopBrowserTab> | undefined;
  readonly front: BrowserTabRef | null;
  /** The tabs selected with the one in front, which its menu, a drag and Ctrl+W act on. */
  readonly selected?: ReadonlyArray<BrowserTabRef> | undefined;
  /** The window the strip is of, into which a tab dragged from another goes. */
  readonly here: BrowserWindowId | null;
  /** The window fills the screen: the tabs take presses up to its top edge. */
  readonly reachesTop?: boolean | undefined;
  /** The groups the tabs are in. */
  readonly groups: ReadonlyArray<DesktopTabGroup>;
  /** Who is on a tab, from the server. */
  readonly presence?: BarPresence | undefined;
  readonly command: (command: DesktopBrowserCommand) => void;
  /** Opens a new tab in front, whose address takes the keys at once. */
  readonly onNewTab: () => void;
  readonly onCover: (what: string, covers: boolean) => void;
  readonly searching: boolean;
  readonly onSearching: (open: boolean) => void;
  /** What was closed that can be opened again, which the tab search lists after the tabs. */
  readonly closed?: ReadonlyArray<DesktopClosed> | undefined;
  /** The editor's switch to save a group, where the server keeps saved groups. */
  readonly saving?: ((group: DesktopTabGroup) => GroupSaving | null) | undefined;
}) {
  const { t, plural } = useI18n();
  const named = usePageNamer();
  const strip = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const [layer, setLayer] = useState<HTMLDivElement | null>(null);
  const [highlight, setHighlight] = useState<HTMLDivElement | null>(null);
  const ends = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(Infinity);
  useLayoutEffect(() => {
    const element = strip.current;
    if (element === null) return;
    const measure = () => {
      const style = getComputedStyle(element);
      const padding = parseFloat(style.paddingInlineStart) + parseFloat(style.paddingInlineEnd);
      setRoom(element.clientWidth - padding - (ends.current?.offsetWidth ?? 0) - GAP);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // A tab that leaves the strip is drawn closing where it was.
  const [seen, setSeen] = useState(tabs);
  const [leaving, setLeaving] = useState<ReadonlyArray<Leaving>>([]);
  // The order the person asked for by a drag, drawn until the browser's comes back with it.
  const [asked, setAsked] = useState<Asked | null>(null);
  if (seen !== tabs) {
    const here = new Set(tabs.map((tab) => tab.ref));
    const gone = seen.flatMap((tab, index) =>
      here.has(tab.ref)
        ? []
        : [{ tab, before: seen.slice(index + 1).find((next) => here.has(next.ref))?.ref ?? null }],
    );
    setSeen(tabs);
    if (gone.length > 0 || leaving.some((each) => here.has(each.tab.ref))) {
      setLeaving((current) => [...current.filter((each) => !here.has(each.tab.ref)), ...gone]);
    }
    if (
      asked !== null &&
      ((sameOrder(tabs, asked.order) &&
        tabs.find((tab) => tab.ref === asked.tab)?.group === asked.group) ||
        !sameSet(tabs, asked.order))
    ) {
      setAsked(null);
    }
  }
  useEffect(() => {
    if (asked === null) return;
    const done = window.setTimeout(() => setAsked(null), ASKED_ORDER_MS);
    return () => window.clearTimeout(done);
  }, [asked]);

  const ordered = useMemo(
    () =>
      asked === null
        ? tabs
        : asked.order.flatMap((ref) => {
            const tab = tabs.find((each) => each.ref === ref);
            if (tab === undefined) return [];
            return tab.ref === asked.tab ? [{ ...tab, group: asked.group }] : [tab];
          }),
    [tabs, asked],
  );

  const byId = useMemo(() => new Map(groups.map((group) => [group.id, group])), [groups]);
  const [chipWidths, setChipWidths] = useState<ReadonlyMap<string, number>>(new Map());
  const measured = useCallback(
    (widths: ReadonlyMap<string, number>) =>
      setChipWidths((current) =>
        widths.size === current.size &&
        [...widths].every(([id, width]) => current.get(id) === width)
          ? current
          : widths,
      ),
    [],
  );
  const collapsed = (group: TabGroupId) => byId.get(group)?.collapsed === true;

  // Closing a tab under the pointer keeps the others' width until the pointer leaves the strip.
  const [frozen, setFrozen] = useState<number | null>(null);
  const [drag, setDrag] = useState<{
    readonly ref: BrowserTabRef;
    readonly index: number;
    readonly group: TabGroupId | null;
  } | null>(null);
  // A group dragged by its chip, and where among the other tabs it would go.
  const [groupDrag, setGroupDrag] = useState<{
    readonly group: TabGroupId;
    readonly index: number;
  } | null>(null);
  // Tabs dragged in together from another window, and where among the others they would go.
  const [blockDrag, setBlockDrag] = useState<{
    readonly refs: ReadonlyArray<BrowserTabRef>;
    readonly index: number;
  } | null>(null);
  const press = useRef<Press | null>(null);
  // A drag the main process carries over this strip, from another window or out of this one's
  // (`BrowserTabDragOver`), and where it draws what is dragged once it is here.
  const carry = useRef<Carry | null>(null);

  /** `order` with the dragged tab where it is held, in the group it would end in, or the dragged group or tabs. */
  const dragged = (order: ReadonlyArray<DesktopBrowserTab>) =>
    groupDrag !== null
      ? groupMovedTo(order, groupDrag.group, groupDrag.index)
      : blockDrag !== null
        ? movedTogether(order, (tab) => blockDrag.refs.includes(tab.ref), blockDrag.index)
        : drag === null
          ? order
          : movedTo(order, drag.ref, drag.index).map((tab) =>
              tab.ref === drag.ref ? { ...tab, group: drag.group } : tab,
            );
  const shownOrder = dragged(ordered);
  const items = itemsOf(ordered, byId, chipWidths);
  const base = layoutStrip(items, room, { frozen });
  const layout = layoutStrip(itemsOf(shownOrder, byId, chipWidths), room, { frozen });
  const lists = listsTabs(ordered.length, room);

  const drawn = useMemo(() => {
    const all: Array<
      | { readonly tab: DesktopBrowserTab; readonly leaving: boolean }
      | { readonly chip: DesktopTabGroup; readonly count: number }
    > = [];
    let last: TabGroupId | null = null;
    for (const tab of ordered) {
      const group = tab.group === null ? undefined : byId.get(tab.group);
      if (group !== undefined && group.id !== last) {
        const count = ordered.filter((each) => each.group === group.id).length;
        all.push({ chip: group, count });
      }
      last = group?.id ?? null;
      all.push({ tab, leaving: false });
    }
    for (const { tab, before } of leaving) {
      const at =
        before === null ? -1 : all.findIndex((each) => "tab" in each && each.tab.ref === before);
      all.splice(at === -1 ? all.length : at, 0, { tab, leaving: true });
    }
    return all;
  }, [ordered, leaving, byId]);

  /**
   * Each group's line: from under its chip's start to the end of its last tab
   * drawn, or under its chip alone while it is collapsed.
   */
  const linesOf = (slots: ReadonlyArray<Slot>) => {
    const at = new Map(slots.map((slot) => [slot.ref, slot]));
    const lines = new Map<string, Room>();
    for (const group of groups) {
      const chip = at.get(chipKey(group.id));
      const last = shownOrder.findLast((tab) => tab.group === group.id);
      const end = last === undefined ? undefined : at.get(last.ref);
      if (chip === undefined || end === undefined) continue;
      const start = chip.x + LINE_INSET;
      const stop = group.collapsed ? chip.x + chip.width - LINE_INSET : end.x + end.width;
      lines.set(lineKey(group.id), { x: start, width: Math.max(0, stop - start) });
    }
    return lines;
  };

  const motion = useMemo(
    () =>
      stripMotion((ref) => setLeaving((current) => current.filter((each) => each.tab.ref !== ref))),
    [],
  );
  useEffect(() => () => motion.stop(), [motion]);
  useLayoutEffect(() => motion.layer(layer), [motion, layer]);
  useLayoutEffect(() => motion.highlight(highlight), [motion, highlight]);

  /** Sends every tab where it goes now; a strip that lists its tabs lays out none. */
  const arrange = () => {
    const targets = new Map<string, Room>();
    if (lists) {
      motion.arrange({
        targets,
        leaving: new Set(),
        folded: new Set(),
        held: new Map(),
        front: null,
      });
      return;
    }
    const folded = new Set<string>();
    for (const slot of layout.slots) {
      targets.set(slot.ref, slot);
      if (slot.folded) folded.add(slot.ref);
    }
    // A chip whose group a drag would end shrinks where it is, and comes back if the tab does.
    for (const slot of base.slots) {
      if (!slot.chip || targets.has(slot.ref)) continue;
      targets.set(slot.ref, { x: slot.x, width: 0 });
      folded.add(slot.ref);
    }
    const lines = linesOf(layout.slots);
    for (const group of groups) {
      const key = lineKey(group.id);
      const line = lines.get(key);
      if (line !== undefined) {
        targets.set(key, line);
        continue;
      }
      // A group whose chip is not drawn, as one a drag would end, draws its line in.
      const chip = targets.get(chipKey(group.id));
      targets.set(key, { x: chip === undefined ? 0 : chip.x + LINE_INSET, width: 0 });
      folded.add(key);
    }
    const closing = new Set<string>();
    for (const { tab, before } of leaving) {
      const next = before === null ? undefined : layout.slots.find((slot) => slot.ref === before);
      targets.set(tab.ref, { x: next?.x ?? layout.width + GAP, width: 0 });
      closing.add(tab.ref);
    }
    const held = press.current;
    const carried = carry.current;
    const holding = new Map<string, number>();
    /** `members`, laid out together where they would go, drawn from where the first is held at `x`. */
    const holdTogether = (members: ReadonlyArray<string>, x: number) => {
      const first = members[0];
      const shift = x - ((first === undefined ? undefined : targets.get(first)?.x) ?? x);
      for (const key of members) {
        const room = targets.get(key);
        if (room !== undefined) holding.set(key, room.x + shift);
      }
    };
    /** The group's chip, tabs and line. */
    const groupMembers = (group: TabGroupId) => [
      chipKey(group),
      lineKey(group),
      ...ordered.filter((tab) => tab.group === group).map((tab) => tab.ref),
    ];
    if (held?.dragging === true && !held.away) {
      if (held.group === null) holding.set(held.ref, held.x);
      else holdTogether(groupMembers(held.group), held.x);
    } else if (carried !== null && carried.x !== null) {
      const { over, x } = carried;
      if (over.group !== null) holdTogether(groupMembers(over.group), x);
      else if (over.tabs.length === 1) holding.set(over.tab, x);
      else
        holdTogether(
          shownOrder.filter((tab) => over.tabs.includes(tab.ref)).map((tab) => tab.ref),
          x,
        );
    }
    motion.arrange({ targets, leaving: closing, folded, held: holding, front });
  };
  useLayoutEffect(arrange);

  // The tab in front is in view.
  const scrolls = layout.scrolls;
  const reveal = useEffectEvent((shown: BrowserTabRef | null, scrolling: boolean) => {
    const element = viewport.current;
    const slot = layout.slots.find((each) => each.ref === shown);
    if (element === null || slot === undefined || !scrolling) return;
    const rtl = getComputedStyle(element).direction === "rtl";
    const start = rtl ? -element.scrollLeft : element.scrollLeft;
    const margin = 24;
    const to =
      slot.x < start + margin
        ? slot.x - margin
        : slot.x + slot.width > start + element.clientWidth - margin
          ? slot.x + slot.width - element.clientWidth + margin
          : null;
    if (to !== null) {
      element.scrollTo({
        left: rtl ? -Math.max(0, to) : Math.max(0, to),
        behavior: reducedMotion() ? "auto" : "smooth",
      });
    }
  });
  // Only as the front changes, or the strip starts to scroll: not as tabs travel.
  useLayoutEffect(() => reveal(front, scrolls), [front, scrolls]);

  /** Where a wheel's notches are taking the strip, while it glides there. */
  const wheelTarget = useRef<number | null>(null);

  // The strip's ends fade where it scrolls past them.
  const [faded, setFaded] = useState({ start: false, end: false, rtl: false });
  const fade = () => {
    const element = viewport.current;
    if (element === null) return;
    const start = Math.abs(element.scrollLeft);
    const next = {
      start: start > 1,
      end: start + element.clientWidth < element.scrollWidth - 1,
      rtl: getComputedStyle(element).direction === "rtl",
    };
    setFaded((current) =>
      current.start === next.start && current.end === next.end && current.rtl === next.rtl
        ? current
        : next,
    );
  };
  useLayoutEffect(fade, [layout.width, room]);
  // And again as the tabs' springs change the strip's width, so a fade never outlives what it hid.
  const refade = useEffectEvent(fade);
  useEffect(() => {
    if (layer === null) return;
    const watch = new ResizeObserver(() => refade());
    watch.observe(layer);
    return () => watch.disconnect();
  }, [layer]);

  // The card of the tab the pointer rests on, as Chrome's hover card: the first waits on how
  // wide the tabs are, the next comes at once and slides there, and it fades as it goes.
  const [previewing, setPreviewing] = useState<{
    readonly ref: BrowserTabRef;
    readonly anchor: DOMRect;
    readonly fades: boolean;
    readonly leaving: boolean;
  } | null>(null);
  const previewTimer = useRef(0);
  /** Whether a card began to go a moment ago: the pointer back on a tab then brings one at once. */
  const previewJustWent = useRef(false);
  const justWentTimer = useRef(0);
  const stopPreview = () => {
    window.clearTimeout(previewTimer.current);
    if (previewing === null || previewing.leaving) return;
    previewJustWent.current = true;
    window.clearTimeout(justWentTimer.current);
    justWentTimer.current = window.setTimeout(() => {
      previewJustWent.current = false;
    }, browserHoverCard.soonAfter);
    if (reducedMotion()) return setPreviewing(null);
    setPreviewing({ ...previewing, leaving: true });
    previewTimer.current = window.setTimeout(() => setPreviewing(null), browserHoverCard.fadeOut);
  };
  const rest = (ref: BrowserTabRef, element: HTMLElement) => {
    window.clearTimeout(previewTimer.current);
    if (press.current !== null || searching) return;
    const anchor = element.getBoundingClientRect();
    if (previewing !== null) {
      setPreviewing({ ref, anchor, fades: previewing.fades, leaving: false });
      return;
    }
    if (previewJustWent.current) {
      setPreviewing({ ref, anchor, fades: false, leaving: false });
      return;
    }
    const widest = Math.max(
      0,
      ...base.slots.filter((slot) => !slot.chip).map((slot) => slot.width),
    );
    previewTimer.current = window.setTimeout(
      () => setPreviewing({ ref, anchor, fades: true, leaving: false }),
      hoverCardDelay(widest, ICON_WIDTH, WIDEST),
    );
  };
  const forgetTimer = useEffectEvent(() => {
    window.clearTimeout(previewTimer.current);
    window.clearTimeout(justWentTimer.current);
  });
  useEffect(() => () => forgetTimer(), []);
  const previewed =
    previewing === null ? undefined : tabs.find((tab) => tab.ref === previewing.ref);
  const covered = previewed !== undefined;
  useEffect(() => {
    onCover("preview", covered);
    return () => onCover("preview", false);
  }, [onCover, covered]);

  // -------------------------------------------------------------------------
  // Pressing and dragging a tab

  const begin = (tab: DesktopBrowserTab, event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0 || isControl(event.target)) return;
    stopPreview();
    // As in Chrome: Ctrl (⌘ on a Mac) selects a tab in or out, Shift every tab up to it.
    if (event.shiftKey || (onMac ? event.metaKey : event.ctrlKey)) {
      command({ _tag: "select", tab: tab.ref, how: event.shiftKey ? "range" : "toggle" });
      return;
    }
    // One of several selected comes in front with them, which a drag takes along.
    const among = selected.length > 1 && selected.includes(tab.ref);
    if (among && tab.ref !== front) command({ _tag: "select", tab: tab.ref, how: "keep" });
    else if (!among && tab.ref !== front) command({ _tag: "show", tab: tab.ref });
    const element = strip.current;
    const drawnAt = motion.drawnAt(tab.ref);
    const from = ordered.findIndex((each) => each.ref === tab.ref);
    if (element === null || layer === null || drawnAt === null || from === -1) return;
    const start = { x: event.clientX, y: event.clientY };
    press.current = {
      pointer: event.pointerId,
      ref: tab.ref,
      element,
      start,
      grab: toStrip(layer, event.clientX) - drawnAt.x,
      from,
      dragging: false,
      away: false,
      anchor: start,
      last: start,
      index: from,
      x: drawnAt.x,
      among,
      group: null,
    };
  };

  /** A press on `group`'s chip: a click collapses it or opens it, a drag moves it whole. */
  const beginGroup = (group: TabGroupId, event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0 || here === null) return;
    stopPreview();
    const element = strip.current;
    const drawnAt = motion.drawnAt(chipKey(group));
    const first = ordered.findIndex((tab) => tab.group === group);
    const ref = ordered[first]?.ref;
    if (element === null || layer === null || drawnAt === null || ref === undefined) return;
    const start = { x: event.clientX, y: event.clientY };
    press.current = {
      pointer: event.pointerId,
      ref,
      element,
      start,
      grab: toStrip(layer, event.clientX) - drawnAt.x,
      // Its tabs are together: as many others are before it as tabs before its first.
      from: first,
      dragging: false,
      away: false,
      anchor: start,
      last: start,
      index: first,
      x: drawnAt.x,
      among: false,
      group,
    };
  };

  /** Tells the main process where the tab dragged off the strip is now. */
  const dragTab = (held: Press, phase: "out" | "move" | "drop" | "cancel") =>
    command({
      _tag: "dragTab",
      tab: held.ref,
      group: held.group,
      phase,
      at: held.last,
      anchor: held.anchor,
      grab: held.grab,
    });

  /**
   * Whether the pointer at `x`, `y` has left the strip, up or down, by more
   * than the strip's magnetism, or the window, to a side: the tab leaves it
   * with the pointer, for a window of its own or another window's strip.
   */
  const offStrip = (x: number, y: number) => {
    const box = strip.current?.getBoundingClientRect();
    return (
      box !== undefined &&
      (y < box.top - TAB_STRIP_MAGNETISM ||
        y > box.bottom + TAB_STRIP_MAGNETISM ||
        x < 0 ||
        x > window.innerWidth)
    );
  };

  /** Whether a drag of `held` takes every tab of the window, which then goes along with them. */
  const takesAll = (held: Press) =>
    (held.group !== null
      ? ordered.filter((tab) => tab.group === held.group).length
      : held.among
        ? selected.length
        : 1) === ordered.length;

  /** Hands `held` to the main process, the pointer off the strip: it carries the drag on from here. */
  const away = (held: Press) => {
    if (layer === null) return;
    held.away = true;
    // In a window of its own what is dragged comes first, where the pointer holds it as here.
    if (!takesAll(held)) {
      const scrolled = viewport.current === null ? 0 : Math.abs(viewport.current.scrollLeft);
      // The tabs selected before it come before it there too.
      const before = held.among
        ? ordered
            .slice(0, held.from)
            .filter((tab) => selected.includes(tab.ref))
            .reduce((sum, tab) => {
              const slot = base.slots.find((each) => each.ref === tab.ref);
              return sum + (slot === undefined ? 0 : slot.width + GAP);
            }, 0)
        : 0;
      held.anchor = {
        x: layer.getBoundingClientRect().left + scrolled + before + held.grab,
        y: held.start.y,
      };
    }
    setDrag(null);
    setGroupDrag(null);
    dragTab(held, "out");
  };

  /** The press ends where the pointer went up: let go there when `dropped`, else put back. */
  const end = (event: Pick<PointerEvent, "pointerId">, dropped: boolean) => {
    const held = press.current;
    if (held === null || held.pointer !== event.pointerId) return;
    press.current = null;
    // A click with no drag selects the tab alone, as in Chrome.
    if (!held.dragging) {
      if (held.among && dropped) command({ _tag: "select", tab: held.ref, how: "only" });
      return;
    }
    if (held.element.hasPointerCapture(held.pointer)) {
      held.element.releasePointerCapture(held.pointer);
    }
    if (held.away) return dragTab(held, dropped ? "drop" : "cancel");
    if (held.group !== null) {
      setGroupDrag(null);
      if (!dropped || held.index === held.from || here === null) return;
      const order = groupMovedTo(ordered, held.group, held.index);
      setAsked({ order: order.map((tab) => tab.ref), tab: held.ref, group: held.group });
      command({ _tag: "moveGroup", group: held.group, to: here, index: held.index });
      return;
    }
    setDrag(null);
    const was = ordered.find((tab) => tab.ref === held.ref)?.group ?? null;
    const order = movedTo(ordered, held.ref, held.index);
    const group = groupAfterMove(order, held.ref, was, collapsed);
    // Let go where it was, it still gathers the tabs selected with it.
    if (!dropped || (held.index === held.from && group === was && !held.among)) return;
    const drawn = held.among ? gatheredAround(order, held.ref, selected) : order;
    setAsked({ order: drawn.map((tab) => tab.ref), tab: held.ref, group });
    command({ _tag: "move", tab: held.ref, index: held.index, group });
  };

  /** The press ends with nothing let go: a dragged tab goes back where it was. */
  const cancel = () => {
    const held = press.current;
    if (held !== null) end({ pointerId: held.pointer }, false);
  };

  /** A group dragged by its chip goes along the strip as one, where its start is. */
  const followGroup = (held: Press, group: TabGroupId) => {
    if (layer === null) return;
    const members = new Set<string>([
      chipKey(group),
      ...ordered.filter((tab) => tab.group === group).map((tab) => tab.ref),
    ]);
    const own = base.slots.filter((slot) => members.has(slot.ref) && !slot.folded);
    const startX = own[0]?.x ?? 0;
    const width = Math.max(0, ...own.map((slot) => slot.x + slot.width)) - startX;
    held.x = Math.min(
      Math.max(0, base.width - width),
      Math.max(0, toStrip(layer, held.last.x) - held.grab),
    );
    held.index = groupIndexAt(ordered, base.slots, members, held.x);
    if (groupDrag === null || groupDrag.index !== held.index) {
      setGroupDrag({ group, index: held.index });
    } else {
      arrange();
    }
  };

  const follow = useEffectEvent((event: PointerEvent) => {
    const held = press.current;
    if (held === null || held.pointer !== event.pointerId || layer === null) return;
    // The button went up where the strip did not hear it.
    if (event.buttons === 0) return cancel();
    held.last = { x: event.clientX, y: event.clientY };
    if (held.away) return dragTab(held, "move");
    const tab = ordered.find((each) => each.ref === held.ref);
    if (tab === undefined) return cancel();
    if (!held.dragging) {
      const moved = Math.hypot(event.clientX - held.start.x, event.clientY - held.start.y);
      if (moved < DRAG_START) return;
      held.dragging = true;
      held.element.setPointerCapture(event.pointerId);
    }
    // Off the strip, or every tab of the window, which takes its window along: the main process
    // takes it on.
    if (takesAll(held) || offStrip(event.clientX, event.clientY)) return away(held);
    if (held.group !== null) return followGroup(held, held.group);
    const slot = base.slots.find((each) => each.ref === held.ref);
    const width = slot?.width ?? 0;
    held.x = Math.min(
      Math.max(0, base.width - width),
      Math.max(0, toStrip(layer, event.clientX) - held.grab),
    );
    held.index = indexAt(items, base.slots, tab, held.x + width / 2);
    const group = groupAfterMove(
      movedTo(ordered, held.ref, held.index),
      held.ref,
      tab.group,
      collapsed,
    );
    if (drag === null || drag.index !== held.index || drag.group !== group) {
      setDrag({ ref: held.ref, index: held.index, group });
    } else {
      arrange();
    }
  });

  // A press ends wherever the pointer goes up, on the strip or not, and Escape puts a dragged tab back.
  const released = useEffectEvent((event: PointerEvent) => {
    const held = press.current;
    if (held?.pointer === event.pointerId) held.last = { x: event.clientX, y: event.clientY };
    end(event, event.type === "pointerup");
  });
  const escaped = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== "Escape" || press.current?.dragging !== true) return;
    event.preventDefault();
    event.stopPropagation();
    cancel();
  });
  useEffect(() => {
    window.addEventListener("pointermove", follow);
    window.addEventListener("pointerup", released);
    window.addEventListener("pointercancel", released);
    window.addEventListener("keydown", escaped, { capture: true });
    return () => {
      window.removeEventListener("pointermove", follow);
      window.removeEventListener("pointerup", released);
      window.removeEventListener("pointercancel", released);
      window.removeEventListener("keydown", escaped, { capture: true });
    };
  }, []);

  // A link dragged over the strip, between two tabs: a mark shows where it would open.
  const [incoming, setIncoming] = useState<number | null>(null);
  /** Where a link dragged over the strip at `clientX` opens among the tabs, and where the mark is. */
  const gapAt = (clientX: number) => {
    // A group's chip is no tab: the index is among the window's tabs.
    const others = base.slots.filter((slot) => !slot.chip);
    if (layer === null || lists) return { index: others.length, x: null };
    const at = toStrip(layer, clientX);
    const index = others.filter((slot) => slot.x + slot.width / 2 < at).length;
    const next = others[index];
    const last = others.at(-1);
    const x =
      next !== undefined
        ? next.x - GAP / 2
        : last !== undefined
          ? last.x + last.width + GAP / 2
          : 0;
    return { index, x };
  };
  /**
   * Draws what the carried drag holds under the pointer, the others making
   * room, once it is among `shown`; answers where it would go, if it is.
   */
  const place = (shown: ReadonlyArray<DesktopBrowserTab>): Placed | null => {
    const carried = carry.current;
    if (carried === null) return null;
    const { over } = carried;
    const present = new Set(shown.map((tab) => tab.ref));
    if (layer === null || lists || !over.tabs.every((ref) => present.has(ref))) {
      carried.x = null;
      setDrag(null);
      setGroupDrag(null);
      setBlockDrag(null);
      return null;
    }
    const at = toStrip(layer, over.x) - over.grab;
    /** Where in the strip `members` start, held at `start`, kept within it. */
    const within = (members: ReadonlySet<string>, start: number) => {
      const own = base.slots.filter((slot) => members.has(slot.ref) && !slot.folded);
      const from = own[0]?.x ?? 0;
      const width = Math.max(0, ...own.map((slot) => slot.x + slot.width)) - from;
      return Math.min(Math.max(0, base.width - width), Math.max(0, start));
    };
    if (over.group !== null) {
      const { group } = over;
      const members = new Set<string>([chipKey(group), ...over.tabs]);
      const x = within(members, at);
      const index = groupIndexAt(ordered, base.slots, members, x);
      carried.x = x;
      if (groupDrag?.group !== group || groupDrag.index !== index) setGroupDrag({ group, index });
      else arrange();
      return { _tag: "group", ref: over.tab, group, index };
    }
    const tab = ordered.find((each) => each.ref === over.tab);
    if (tab === undefined) return null;
    if (over.tabs.length === 1) {
      const x = within(new Set([tab.ref]), at);
      const width = base.slots.find((slot) => slot.ref === tab.ref)?.width ?? 0;
      const index = indexAt(items, base.slots, tab, x + width / 2);
      const group = groupAfterMove(movedTo(ordered, tab.ref, index), tab.ref, tab.group, collapsed);
      carried.x = x;
      if (drag?.ref !== tab.ref || drag.index !== index || drag.group !== group) {
        setDrag({ ref: tab.ref, index, group });
      } else arrange();
      return { _tag: "tab", ref: tab.ref, index, group };
    }
    // Several, held by one of them: they start before it by the width of those before it.
    const members = new Set<string>(over.tabs);
    const before = ordered
      .slice(
        0,
        ordered.findIndex((each) => each.ref === tab.ref),
      )
      .filter((each) => members.has(each.ref))
      .reduce((sum, each) => {
        const slot = base.slots.find((one) => one.ref === each.ref);
        return sum + (slot === undefined ? 0 : slot.width + GAP);
      }, 0);
    const x = within(members, at - before);
    const index = groupIndexAt(ordered, base.slots, members, x);
    carried.x = x;
    if (blockDrag?.index !== index || !sameRefs(blockDrag.refs, over.tabs)) {
      setBlockDrag({ refs: over.tabs, index });
    } else arrange();
    return { _tag: "tabs", ref: tab.ref, refs: over.tabs, index };
  };

  /** Puts what was carried in where the strip draws it, as the person let it go there. */
  const putCarried = (placed: Placed) => {
    if (here === null) return;
    switch (placed._tag) {
      case "group": {
        const order = groupMovedTo(ordered, placed.group, placed.index);
        setAsked({ order: order.map((tab) => tab.ref), tab: placed.ref, group: placed.group });
        command({ _tag: "moveGroup", group: placed.group, to: here, index: placed.index });
        return;
      }
      case "tab": {
        const order = movedTo(ordered, placed.ref, placed.index);
        setAsked({ order: order.map((tab) => tab.ref), tab: placed.ref, group: placed.group });
        command({ _tag: "move", tab: placed.ref, index: placed.index, group: placed.group });
        return;
      }
      case "tabs": {
        const order = movedTogether(ordered, (tab) => placed.refs.includes(tab.ref), placed.index);
        setAsked({ order: order.map((tab) => tab.ref), tab: placed.ref, group: null });
        // The tab held goes before the first tab after them, and those selected with it gather
        // around it, as the browser puts tabs dragged together.
        const rest = ordered.filter((tab) => !placed.refs.includes(tab.ref));
        const others = ordered.filter((tab) => tab.ref !== placed.ref);
        const next = rest[placed.index];
        const index = next === undefined ? others.length : others.indexOf(next);
        command({ _tag: "move", tab: placed.ref, index, group: null });
        return;
      }
    }
  };

  const draggedOver = useEffectEvent((over: BrowserTabDragOver) => {
    if (over === null) {
      if (carry.current === null) return;
      carry.current = null;
      setDrag(null);
      setGroupDrag(null);
      setBlockDrag(null);
      return;
    }
    carry.current = { over, x: carry.current?.x ?? null };
    const placed = place(ordered);
    if (!over.drop) return;
    carry.current = null;
    setDrag(null);
    setGroupDrag(null);
    setBlockDrag(null);
    if (placed !== null) putCarried(placed);
  });
  useEffect(() => bridge.onTabDragOver(draggedOver), [bridge]);
  // What is carried comes into this window after the main process says where the pointer is.
  const placeCarried = useEffectEvent((shown: ReadonlyArray<DesktopBrowserTab>) => {
    if (carry.current !== null) place(shown);
  });
  useLayoutEffect(() => placeCarried(ordered), [ordered]);

  const close = (tab: DesktopBrowserTab, byPointer: boolean) => {
    // Closed with the pointer, the others keep their width while it stays, so the next close button comes under it.
    const unpinned = base.slots.find(
      (slot) =>
        !slot.chip &&
        !slot.folded &&
        ordered.find((each) => each.ref === slot.ref)?.pinned === false,
    );
    if (byPointer && unpinned !== undefined) setFrozen(unpinned.width);
    command({ _tag: "close", tab: tab.ref });
  };

  // -------------------------------------------------------------------------
  // A link or text dropped on the strip

  /** Where a drop lands: in the tab under it, or else in a new tab. */
  const [dropOn, setDropOn] = useState<BrowserTabRef | "new" | null>(null);
  /**
   * Where a link or text dropped at `event` goes: into the tab under it, or a
   * new tab between two near a tab's edge, or last on the rest of the strip.
   */
  const dropTargetOf = (
    event: ReactDragEvent<HTMLElement>,
  ):
    | { readonly _tag: "tab"; readonly ref: BrowserTabRef }
    | { readonly _tag: "between"; readonly index: number; readonly x: number | null }
    | { readonly _tag: "new" } => {
    const { target } = event;
    const under = target instanceof Element ? target.closest("[data-tab-ref]") : null;
    const ref = ordered.find((tab) => tab.ref === under?.getAttribute("data-tab-ref"))?.ref;
    if (under === null || ref === undefined) return { _tag: "new" };
    const box = under.getBoundingClientRect();
    if (dropsInto(event.clientX, box.left, box.width)) return { _tag: "tab", ref };
    return { _tag: "between", ...gapAt(event.clientX) };
  };
  const dragOver = (event: ReactDragEvent<HTMLElement>) => {
    if (!opensDropped(event.dataTransfer.types)) return;
    event.preventDefault();
    const target = dropTargetOf(event);
    const on = target._tag === "tab" ? target.ref : target._tag === "new" ? "new" : null;
    if (on !== dropOn) setDropOn(on);
    // Between two tabs, the mark a tab dragged from another window shows.
    setIncoming(target._tag === "between" ? target.x : null);
  };
  const dragLeave = (event: ReactDragEvent<HTMLElement>) => {
    const into = event.relatedTarget;
    if (into instanceof Node && event.currentTarget.contains(into)) return;
    setDropOn(null);
    setIncoming(null);
  };
  const drop = (event: ReactDragEvent<HTMLElement>) => {
    setDropOn(null);
    setIncoming(null);
    if (!opensDropped(event.dataTransfer.types)) return;
    event.preventDefault();
    const input = droppedInput(event.dataTransfer);
    if (input === null) return;
    const target = dropTargetOf(event);
    command(
      target._tag === "tab"
        ? { _tag: "go", tab: target.ref, input }
        : target._tag === "between"
          ? {
              _tag: "open",
              input,
              at: { index: target.index, group: groupAt(ordered, target.index, collapsed) },
            }
          : { _tag: "open", input },
    );
  };

  // -------------------------------------------------------------------------

  // The group whose editor is open, under its chip.
  const [editing, setEditing] = useState<TabGroupId | null>(null);
  // Its chip, once drawn: a group just made may come after the ask to edit it.
  const [anchor, setAnchor] = useState<{
    readonly group: TabGroupId;
    readonly element: HTMLElement;
  } | null>(null);
  const editingGroup = editing === null ? undefined : byId.get(editing);
  const editingAnchor = anchor !== null && anchor.group === editing ? anchor.element : undefined;
  // A new tab from the editor goes last of the group, beside its last tab.
  const editingLast =
    editing === null ? undefined : ordered.findLast((tab) => tab.group === editing)?.ref;
  const editorOpen =
    editingGroup !== undefined && editingAnchor !== undefined && editingLast !== undefined;
  // A group the person just made, from a tab's menu: its editor opens on its name.
  useEffect(() => bridge.onEditGroup(setEditing), [bridge]);
  useEffect(() => {
    onCover("groupEditor", editorOpen);
    return () => onCover("groupEditor", false);
  }, [onCover, editorOpen]);
  const groupName = useGroupName();
  /** The faces on a group's chip: the bots on its tabs now. */
  const chipFaces = (group: DesktopTabGroup) =>
    presence === undefined
      ? []
      : groupFaces(
          ordered.filter((tab) => tab.group === group.id).map((tab) => presence.faces(tab.ref)),
        );

  const tabOf = (tab: DesktopBrowserTab, width: number | null, closing: boolean) => {
    const group = tab.group === null ? undefined : byId.get(tab.group);
    return (
      <Tab
        key={tab.ref}
        tab={tab}
        width={width}
        folded={width === null && group?.collapsed === true}
        groupName={group === undefined ? null : groupName(group)}
        room={
          width ??
          layout.slots.find((slot) => slot.ref === tab.ref)?.width ??
          base.slots.find((slot) => slot.ref === tab.ref)?.width ??
          0
        }
        inFront={tab.ref === front}
        selected={tab.ref === front || selected.includes(tab.ref)}
        reachesTop={reachesTop && !lists}
        held={drag?.ref === tab.ref}
        raised={
          (groupDrag !== null && tab.group === groupDrag.group) ||
          blockDrag?.refs.includes(tab.ref) === true
        }
        dropOn={dropOn === tab.ref}
        closing={closing}
        face={presence?.face(tab.ref) ?? null}
        ref={(element) => motion.tab(tab.ref, element)}
        onShow={() => command({ _tag: "show", tab: tab.ref })}
        onClose={(byPointer) => close(tab, byPointer)}
        onMute={() => command({ _tag: "mute", tab: tab.ref, muted: !tab.muted })}
        onMenu={(at) => {
          stopPreview();
          command({ _tag: "tabMenu", tab: tab.ref, at });
        }}
        onPointerDown={(event) => begin(tab, event)}
        onRest={(element) => rest(tab.ref, element)}
      />
    );
  };

  const chipOf = (group: DesktopTabGroup, count: number) => (
    <GroupChip
      key={chipKey(group.id)}
      group={group}
      count={count}
      faces={chipFaces(group)}
      raised={groupDrag?.group === group.id}
      onPointerDown={(event) => beginGroup(group.id, event)}
      ref={(element) => {
        motion.tab(chipKey(group.id), element);
        if (element !== null && group.id === editing && anchor?.element !== element) {
          setAnchor({ group: group.id, element });
        }
      }}
      onToggle={() => {
        stopPreview();
        command({ _tag: "editGroup", group: group.id, collapsed: !group.collapsed });
      }}
      onEdit={() => {
        stopPreview();
        setEditing(group.id);
      }}
    />
  );

  const newTab = (
    <button
      type="button"
      className={cn(
        "ink mb-1 inline-flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground",
        dropOn === "new" && "bg-muted text-foreground",
      )}
      aria-label={t("desktopBrowser.newTab")}
      onClick={onNewTab}
    >
      <Icon icon={PlusIcon} />
    </button>
  );

  const others = lists ? ordered.filter((tab) => tab.ref !== front) : [];
  const frontTab = ordered.find((tab) => tab.ref === front);

  return (
    <div
      ref={strip}
      // Where the tabs reach the top, the room above them is theirs, not the window's to move.
      className={cn(
        "flex h-10 shrink-0 items-end gap-0.5 px-1.5",
        reachesTop && !lists ? "pt-0" : "pt-1.5",
      )}
      onDragOver={dragOver}
      onDragLeave={dragLeave}
      onDrop={drop}
      onPointerLeave={() => {
        setFrozen(null);
        stopPreview();
      }}
      onLostPointerCapture={(event) => {
        const held = press.current;
        if (held?.pointer !== event.pointerId) return;
        // Taken away along the strip, as by another window coming in front: put back. Off the
        // strip the pointer is likely let go already, outside the window: it is let go there.
        end(event, held.away);
      }}
    >
      {lists ? (
        <div
          role="tablist"
          aria-label={t("desktopBrowser.tabs")}
          aria-multiselectable
          className="flex min-w-0 items-end gap-0.5 [-webkit-app-region:no-drag]"
        >
          {frontTab !== undefined && tabOf(frontTab, Math.max(0, room - 40), false)}
          {others.length > 0 && (
            <MenuPrimitive.Root onOpenChange={(open) => onCover("tabs", open)}>
              <MenuPrimitive.Trigger
                className="ink mb-1 h-7 shrink-0 rounded-full px-2.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
                aria-label={plural("desktopBrowser.otherTabs", others.length)}
              >
                +{others.length}
              </MenuPrimitive.Trigger>
              <MenuPrimitive.Portal>
                <MenuPrimitive.Positioner
                  side="bottom"
                  align="start"
                  sideOffset={6}
                  className="z-50"
                >
                  <MenuPrimitive.Popup className={cn(popup, "min-w-56")}>
                    {others.map((tab) => (
                      <MenuItem
                        key={tab.ref}
                        onClick={() => command({ _tag: "show", tab: tab.ref })}
                        icon={<ListedTabIcon tab={tab} face={presence?.face(tab.ref) ?? null} />}
                      >
                        <span className="max-w-56 truncate">{tabName(tab, named)}</span>
                      </MenuItem>
                    ))}
                  </MenuPrimitive.Popup>
                </MenuPrimitive.Positioner>
              </MenuPrimitive.Portal>
            </MenuPrimitive.Root>
          )}
        </div>
      ) : (
        <div
          ref={viewport}
          onScroll={fade}
          onScrollEnd={() => {
            wheelTarget.current = null;
          }}
          onWheel={(event) => {
            const element = viewport.current;
            if (element === null || !scrolls || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) {
              return;
            }
            wheelAlong(element, event.deltaY, wheelTarget);
          }}
          style={{ maskImage: fadeOf(faded) }}
          // The tabs are pressed and dragged, and scrolled with the wheel: never the window's to move.
          className={cn(
            "min-w-0 shrink overflow-x-auto overflow-y-hidden [scrollbar-width:none] [-webkit-app-region:no-drag] [&::-webkit-scrollbar]:hidden",
            reachesTop && "pt-1.5",
          )}
        >
          <div
            ref={setLayer}
            role="tablist"
            aria-label={t("desktopBrowser.tabs")}
            aria-multiselectable
            className="relative h-8.5"
          >
            <div
              ref={setHighlight}
              aria-hidden
              className="pointer-events-none absolute start-0 top-0 h-8.5 rounded-t-lg bg-background"
            />
            {drawn.map((each) =>
              "chip" in each ? chipOf(each.chip, each.count) : tabOf(each.tab, null, each.leaving),
            )}
            {/* Over the tabs, so a tab's own background never hides its group's line. */}
            {groups.map((group) => (
              <span
                key={lineKey(group.id)}
                ref={(element) => motion.tab(lineKey(group.id), element)}
                aria-hidden
                style={groupTint(group)}
                className="pointer-events-none absolute start-0 bottom-0 h-0.5 rounded-full bg-(--group)"
              />
            ))}
            {incoming !== null && (
              <div
                aria-hidden
                className="pointer-events-none absolute top-1.5 h-5.5 w-0.5 rounded-full bg-primary"
                style={{ insetInlineStart: incoming - 1 }}
              />
            )}
          </div>
        </div>
      )}
      <div ref={ends} onPointerEnter={stopPreview} className="flex shrink-0 items-end gap-0.5">
        {newTab}
        <TabSearch
          tabs={everyTab}
          closed={closed}
          front={front}
          presence={presence}
          open={searching}
          onOpen={(open) => {
            stopPreview();
            onSearching(open);
            onCover("search", open);
          }}
          command={command}
        />
      </div>
      <ChipMeasure groups={groups} faces={chipFaces} onMeasured={measured} />
      {editorOpen && (
        <GroupEditor
          key={editingGroup.id}
          group={editingGroup}
          last={editingLast}
          alone={ordered.every((tab) => tab.group === editingGroup.id)}
          saving={saving?.(editingGroup) ?? null}
          anchor={editingAnchor}
          onClose={() => setEditing(null)}
          command={command}
        />
      )}
      {previewed !== undefined && previewing !== null && (
        <TabPreview
          bridge={bridge}
          tab={previewed}
          inFront={previewed.ref === front}
          anchor={previewing.anchor}
          fades={previewing.fades}
          leaving={previewing.leaving}
        />
      )}
    </div>
  );
}

/** The mask that fades the strip's ends where it scrolls past them. */
const fadeOf = ({ start, end, rtl }: { start: boolean; end: boolean; rtl: boolean }) => {
  if (!start && !end) return undefined;
  const towards = rtl ? "to left" : "to right";
  const edge = "24px";
  return `linear-gradient(${towards}, ${start ? "transparent" : "black"}, black ${edge}, black calc(100% - ${edge}), ${end ? "transparent" : "black"})`;
};

/** A wheel's turn at least this many px is a notch, which glides; less is a touchpad's, which follows at once. */
const NOTCH = 40;

/**
 * Scrolls the strip `delta` px along for the wheel turned over it, as
 * Chrome's strip does: a wheel's notch glides there, adding to where the
 * notches before were taking it, and a touchpad's stream follows the fingers.
 * Reduced motion jumps there.
 */
const wheelAlong = (element: HTMLElement, delta: number, target: { current: number | null }) => {
  // Along the strip from its start, whichever way the page reads: `scrollLeft` is negative right to left.
  const rtl = getComputedStyle(element).direction === "rtl";
  const most = element.scrollWidth - element.clientWidth;
  const from = Math.abs(element.scrollLeft);
  if (Math.abs(delta) < NOTCH || reducedMotion()) {
    target.current = null;
    element.scrollLeft = rtl ? -(from + delta) : from + delta;
    return;
  }
  const to = Math.min(most, Math.max(0, (target.current ?? from) + delta));
  target.current = to;
  element.scrollTo({ left: rtl ? -to : to, behavior: "smooth" });
};

/** Whether `target` is one of a tab's own buttons, which a press on does not drag. */
const isControl = (target: EventTarget) =>
  target instanceof Element && target.closest("[data-tab-control]") !== null;

/** `x` on the screen, in px from the strip's start, whichever way the page reads. */
const toStrip = (layer: HTMLElement, x: number) => {
  const box = layer.getBoundingClientRect();
  return getComputedStyle(layer).direction === "rtl" ? box.right - x : x - box.left;
};

const sameOrder = (tabs: ReadonlyArray<DesktopBrowserTab>, order: ReadonlyArray<BrowserTabRef>) =>
  tabs.length === order.length && tabs.every((tab, index) => tab.ref === order[index]);

const sameSet = (tabs: ReadonlyArray<DesktopBrowserTab>, order: ReadonlyArray<BrowserTabRef>) =>
  tabs.length === order.length && tabs.every((tab) => order.includes(tab.ref));

const sameRefs = (a: ReadonlyArray<BrowserTabRef>, b: ReadonlyArray<BrowserTabRef>) =>
  a.length === b.length && a.every((ref, index) => ref === b[index]);

function Tab({
  tab,
  width,
  room: fits,
  inFront,
  selected,
  reachesTop,
  held,
  raised,
  dropOn,
  closing,
  folded,
  groupName,
  face,
  ref,
  onShow,
  onClose,
  onMute,
  onMenu,
  onPointerDown,
  onRest,
}: {
  readonly tab: DesktopBrowserTab;
  /** Its width when the strip does not lay it out itself; `null` when it does. */
  readonly width: number | null;
  /** The width it goes to, which decides what of it shows. */
  readonly room: number;
  readonly inFront: boolean;
  /** Selected, in front or with the tab in front. */
  readonly selected: boolean;
  /** Presses up to the window's top edge, above the tab, are the tab's. */
  readonly reachesTop: boolean;
  /** Dragged along the strip: it lies over the tabs it passes. */
  readonly held: boolean;
  /** Its group is dragged by its chip: it lies over the tabs it passes, as it looks. */
  readonly raised: boolean;
  /** A link or text dragged over it opens in it when dropped. */
  readonly dropOn: boolean;
  /** Drawn closing: it no longer answers. */
  readonly closing: boolean;
  /** In a collapsed group: drawn at no width, it no longer answers. */
  readonly folded: boolean;
  /** The name of its group, for assistive technology. */
  readonly groupName: string | null;
  /** The bot on the tab, whose badge is on its icon. */
  readonly face: TabFace | null;
  readonly ref: (element: HTMLDivElement | null) => void;
  readonly onShow: () => void;
  /** Closes the tab; `byPointer` when the pointer did, not a key. */
  readonly onClose: (byPointer: boolean) => void;
  readonly onMute: () => void;
  /** Opens the tab's menu `at`: the pointer, or under the tab from the keyboard. */
  readonly onMenu: (at: { readonly x: number; readonly y: number }) => void;
  readonly onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  readonly onRest: (element: HTMLElement) => void;
}) {
  const { t } = useI18n();
  const name = tabName(tab, usePageNamer());
  const icon = tab.pinned || fits < TITLE_FROM;
  const closable = !tab.pinned && (inFront ? fits >= TITLE_FROM : fits >= CLOSE_FROM);
  const sound = tab.audible || tab.muted;
  const using = useInUse(tab.using);
  // The whole name and what the tab is, for assistive technology. The pointer has the preview
  // that rests under the tab, so no native tooltip comes over it.
  const hint = [
    name,
    using,
    tab.pinned ? t("desktopBrowser.tabStrip.pinned") : null,
    groupName === null ? null : t("desktopBrowser.tabGroups.in", { group: groupName }),
  ]
    .filter((part) => part !== null)
    .join(" · ");
  return (
    <div
      ref={ref}
      data-tab-ref={tab.ref}
      inert={closing || folded}
      aria-hidden={folded || undefined}
      style={width === null ? undefined : { width }}
      onPointerDown={onPointerDown}
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse") onRest(event.currentTarget);
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        onMenu({ x: event.clientX, y: event.clientY });
      }}
      className={cn(
        "flex h-8.5 min-w-0 touch-none items-center rounded-t-lg text-sm select-none",
        // Clipped to its width, and to the top edge its press area reaches. Not by
        // `overflow-x: clip`: Chromium hit tests a box clipped along one axis as clipped along
        // both, and a press above the tab would go to the strip.
        reachesTop ? "[clip-path:inset(calc(var(--spacing)*-1.5)_0_0)]" : "[clip-path:inset(0)]",
        width === null ? "absolute start-0 top-0" : "relative shrink-0",
        icon ? "justify-center gap-1 px-1.5" : "gap-2 ps-2.5 pe-1.5",
        // A folded tab shrinks to nothing: its padding would keep it a sliver wide.
        folded && "px-0",
        // A tab's hover comes on `out` and goes on `in`, as Chrome's; the tab in front has none.
        inFront
          ? cn("text-foreground", width !== null && "bg-background")
          : // Selected with it, as Chrome draws them: between the strip and the tab in front.
            selected
            ? "bg-background/60 text-foreground"
            : "text-muted-foreground transition-[background-color] duration-(--browser-tab-hover) ease-browser-in hover:bg-muted hover:ease-browser-out motion-reduce:transition-none",
        held && "z-10 bg-background",
        raised && "z-10",
        dropOn && "bg-muted text-foreground outline-2 -outline-offset-2 outline-accent",
      )}
    >
      <button
        type="button"
        role="tab"
        aria-selected={selected}
        onClick={(event) => {
          // A press shows the tab as it goes down; a key's click is the one that shows it.
          if (event.detail === 0) onShow();
        }}
        onAuxClick={(event) => {
          // The middle button closes a tab, as in any browser; a pinned one stays.
          if (event.button === 1 && !tab.pinned) onClose(true);
        }}
        onKeyDown={(event) => {
          if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
            event.preventDefault();
            const box = event.currentTarget.getBoundingClientRect();
            onMenu({ x: box.left, y: box.bottom });
          }
        }}
        className={cn(
          "absolute inset-x-0 bottom-0 rounded-t-lg outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent",
          reachesTop ? "-top-1.5" : "top-0",
        )}
      >
        <span className="sr-only">{hint}</span>
      </button>
      <span className="pointer-events-none relative shrink-0">
        {tab.crashed ? (
          // Its page went: the tab says so in place of its site's icon, as Chrome's does.
          <Icon icon={FileXIcon} className="text-muted-foreground" />
        ) : (
          <TabIcon
            url={tab.url}
            title={tab.title}
            icon={tab.icon}
            internal={tab.internal}
            loading={tab.loading}
            waiting={tab.waiting}
          />
        )}
        {face !== null && (
          // On a narrow tab whose sound shows on the icon's end, it takes the other corner.
          <TabBadge
            face={face}
            narrow={icon}
            className={cn(
              "-bottom-1.5",
              icon && sound ? "-start-1.5" : "-end-1.5",
              inFront || held
                ? "[--avatar-cutout:var(--background)]"
                : "[--avatar-cutout:var(--sidebar)]",
            )}
          />
        )}
        {icon && (
          // Too narrow for the dot of its own, it shows on the icon.
          <InUse using={tab.using} className="absolute -end-1 -top-0.5 ring-2 ring-background" />
        )}
        {icon && sound && (
          // Too narrow for its button, the sound shows on the icon.
          <span
            aria-hidden
            className="absolute -end-1.5 -bottom-1 flex size-3.5 items-center justify-center rounded-full bg-background text-foreground"
          >
            {tab.muted ? (
              <Icon icon={VolumeXIcon} size="2xs" />
            ) : (
              <Icon icon={Volume2Icon} size="2xs" />
            )}
          </span>
        )}
      </span>
      {!icon && <span className="pointer-events-none min-w-0 flex-1 truncate">{name}</span>}
      {!icon && <InUse using={tab.using} />}
      {!icon && sound && (
        <button
          type="button"
          data-tab-control
          aria-label={
            tab.muted ? t("desktopBrowser.tabStrip.unmute") : t("desktopBrowser.tabStrip.mute")
          }
          onClick={onMute}
          className="ink relative inline-flex size-5 shrink-0 items-center justify-center rounded-full hover:bg-muted-strong"
        >
          {tab.muted ? (
            <Icon icon={VolumeXIcon} size="sm" />
          ) : (
            <Icon icon={Volume2Icon} size="sm" />
          )}
        </button>
      )}
      {closable && (
        <button
          type="button"
          data-tab-control
          aria-label={t("desktopBrowser.closeTab")}
          onClick={(event) => onClose(event.detail > 0)}
          className="ink relative inline-flex size-5 shrink-0 items-center justify-center rounded-full hover:bg-muted-strong"
        >
          <Icon icon={XIcon} size="sm" />
        </button>
      )}
    </div>
  );
}
