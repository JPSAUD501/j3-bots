// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserTabGroupAsked, BrowserTabRef, SavedTabGroupId } from "@j3-bots/contracts";
import { botColors } from "@j3-bots/design-tokens/names";
import * as SecureRandom from "effect/crypto/SecureRandom";
import type {
  BrowserAppId,
  BrowserInternalPage,
  BrowserWindowId,
  BrowserWindowKind,
  DesktopTabGroup,
  TabGroupColor,
  TabGroupId,
  TabSelection,
} from "@j3-bots/desktop-bridge";
import type { SessionWindow } from "./sessionStore.ts";
import type { FailedLoad } from "./tab.ts";
import type { TabHistory } from "./tabHistory.ts";

// The desktop's tabs as the browser's windows hold them (decision 0142):
// which window each is in, in what order, which one is in front of each
// window, which window the person used last, and what was closed that can be
// opened again: tabs, groups and windows, as Chrome's recently closed. A
// window here is its strip of tabs, open on the screen or put away: nothing
// here knows of either. The app draws what this says, and
// changes a tab's record only through what this offers.
//
// A window is shared or private, and so is each tab, which never goes to a
// window of the other kind (decision 0169): the window a tab is asked for in
// is taken only when it is the tab's kind. Each kind keeps its own closed
// tabs, and the private windows' go with the last of them.
//
// Each window's order holds two rules: its pinned tabs come first, and the
// tabs of a group sit together, where its first tab is. A group is in one
// window, and lasts while it has a tab; a pinned tab is in none. A window
// lives while it holds a tab: one whose last tab closes, or goes to another
// window, is gone.
//
// A window of an installed app (decision 0175) holds the one tab it was made
// for: a tab opened from it, or from nowhere in particular, goes to the
// window of the browser used last, and no tab is moved into it. So does the
// window a page opened at a size of its own, a pop-up of either kind.

/** How many closed things can be opened again, as Chromium's `TabRestoreService` keeps. */
export const CLOSED_KEPT = 25;

/** A tab whose page crashed: what it showed as it went, to draw it and open it again. */
export interface Crashed {
  readonly title: string;
  readonly history: TabHistory | null;
}

/** A tab the app shows, and what it knows of it beyond its page. */
export interface StripTab {
  /** The kind of window it is in, and only ever goes to. */
  readonly kind: BrowserWindowKind;
  readonly pinned: boolean;
  /** The group it is in, if any. */
  readonly group: TabGroupId | null;
  /** The page that failed to load, for the tab to say why and to try again. */
  readonly failed: FailedLoad | null;
  /** Its page crashed: the tab stays, with no page, until the person reloads it or closes it. */
  readonly crashed: Crashed | null;
  /** The address the person or a bot is opening, until its page arrives or the opening fails. */
  readonly pending: string | null;
  /** The last address the tab showed, to open it again once closed. */
  readonly url: string;
  /** What finding in the page looks for now. */
  readonly finding: string;
  /** The app's own page drawn while the tab is on its blank page, as the bookmarks. */
  readonly internal: BrowserInternalPage | null;
}

type Held = { -readonly [K in keyof StripTab]: StripTab[K] } & { window: BrowserWindowId };
type HeldGroup = { -readonly [K in keyof DesktopTabGroup]: DesktopTabGroup[K] };

/** What changes of a group: its name, its color, whether it is collapsed. */
type GroupChange = Partial<Pick<DesktopTabGroup, "title" | "color" | "collapsed">>;

/** A tab as it closed, to open again as it was. */
export interface ClosedTab {
  /** The last address it showed; empty for one on the app's own page alone. */
  readonly url: string;
  readonly internal: BrowserInternalPage | null;
  readonly pinned: boolean;
  /** Its pages to go back and forward to, the one shown among them. */
  readonly history: TabHistory | null;
}

/**
 * Something closed that can be opened again: a tab, where it was in its
 * window and its group; a group closed whole, with its tabs; a window put
 * away with its tabs, which stay open there; or a window of an earlier
 * launch the person did not continue in (`earlier`), with its tabs as that
 * launch left them, under their refs. `window` is `null` for one of an
 * earlier launch, whose windows are not this one's.
 */
export type Closed =
  | {
      readonly kind: "tab";
      readonly id: string;
      readonly window: BrowserWindowId | null;
      readonly index: number;
      readonly group: DesktopTabGroup | null;
      readonly tab: ClosedTab;
    }
  | {
      readonly kind: "group";
      readonly id: string;
      readonly window: BrowserWindowId | null;
      readonly index: number;
      readonly group: DesktopTabGroup;
      readonly tabs: ReadonlyArray<ClosedTab>;
    }
  | { readonly kind: "window"; readonly id: string; readonly window: BrowserWindowId }
  | { readonly kind: "earlier"; readonly id: string; readonly kept: SessionWindow };

/**
 * What an earlier launch could open again: a tab or a group, of none of
 * this launch's windows, or one of its windows.
 */
type ClosedBefore =
  | Omit<Extract<Closed, { readonly kind: "tab" }>, "id" | "window">
  | Omit<Extract<Closed, { readonly kind: "group" }>, "id" | "window">
  | Omit<Extract<Closed, { readonly kind: "earlier" }>, "id">;

/** A window's strip: its kind, its tabs in order, and the one in front; and the app whose window it is, if any. */
interface Window {
  readonly kind: BrowserWindowKind;
  readonly order: Array<BrowserTabRef>;
  front: BrowserTabRef | null;
  /** The name the person gave it: empty for none. */
  name: string;
  /**
   * The tabs the person selected with the one in front. Only while it holds
   * the tab in front: a tab brought in front otherwise is selected alone.
   */
  selected: Set<BrowserTabRef>;
  /** The tab a Shift click selects from: the last one clicked alone or with Ctrl. */
  anchor: BrowserTabRef | null;
  readonly app: BrowserAppId | null;
  /** A page opened it at a size of its own, for the one tab it holds. */
  readonly popup: boolean;
}

/** Whether `window` holds one tab, with no strip: an app's, or a pop-up. */
const single = (window: Window) => window.app !== null || window.popup;

export interface Strip {
  /** Every window, in the order they were made. */
  readonly windows: () => ReadonlyArray<BrowserWindowId>;
  /** Every tab, window by window, each window's in its strip's order. */
  readonly all: () => ReadonlyArray<BrowserTabRef>;
  /** `window`'s tabs in its strip's order: none for a window that is gone. */
  readonly order: (window: BrowserWindowId) => ReadonlyArray<BrowserTabRef>;
  /** The tab in front in `window`, if it has any. */
  readonly front: (window: BrowserWindowId) => BrowserTabRef | null;
  /** The tabs selected in `window`, in its order: the tab in front, and those selected with it. */
  readonly selected: (window: BrowserWindowId) => ReadonlyArray<BrowserTabRef>;
  /** Selects `ref` as a click does, in front of its window (`TabSelection`). */
  readonly select: (ref: BrowserTabRef, how: TabSelection) => void;
  /** The name the person gave `window`: empty for none. */
  readonly nameOf: (window: BrowserWindowId) => string;
  /** Names `window`, as the person asked; an empty name takes it off. */
  readonly name: (window: BrowserWindowId, name: string) => void;
  /** The window `ref` is in. */
  readonly windowOf: (ref: BrowserTabRef) => BrowserWindowId | undefined;
  /** What kind of window `window` is; `undefined` for one that is gone. */
  readonly kindOf: (window: BrowserWindowId) => BrowserWindowKind | undefined;
  /** Every window, the one used last first. */
  readonly byUse: () => ReadonlyArray<BrowserWindowId>;
  /**
   * The window of `kind` the person used last, where a tab of that kind from
   * nowhere in particular goes; `null` with none. Never an app's, nor a pop-up.
   */
  readonly lastUsed: (kind: BrowserWindowKind) => BrowserWindowId | null;
  /** A new window of `kind` with no tab yet, the one used last; it is gone if it gets none. */
  readonly newWindow: (kind: BrowserWindowKind) => BrowserWindowId;
  /** A new shared window of the installed app `app`, with no tab yet: it takes one, and is gone if it gets none. */
  readonly newAppWindow: (app: BrowserAppId) => BrowserWindowId;
  /** The installed app whose window `window` is; `null` for a window of the browser. */
  readonly appOf: (window: BrowserWindowId) => BrowserAppId | null;
  /** Whether a page opened `window` at a size of its own, for one tab. */
  readonly isPopup: (window: BrowserWindowId) => boolean;
  /** Whether `window` holds one tab and has no strip: an installed app's, or a pop-up. */
  readonly holdsOne: (window: BrowserWindowId) => boolean;
  /** The person used `window`: it is the one used last. */
  readonly used: (window: BrowserWindowId) => void;
  /** Forgets `window` if it holds no tab, as one whose first tab never came. */
  readonly dropEmpty: (window: BrowserWindowId) => void;
  /** What is known of `ref`, as it is now. */
  readonly at: (ref: BrowserTabRef) => StripTab | undefined;
  /**
   * A tab of `kind` the browser opened: it sits beside its opener, in the
   * opener's window and group, after the pinned tabs, or goes last in the
   * window of its kind used last, or in a new one when there is none; it
   * takes the front only where no tab has it.
   */
  readonly opened: (
    ref: BrowserTabRef,
    kind: BrowserWindowKind,
    opener: BrowserTabRef | null,
  ) => void;
  /**
   * A tab of `kind` the person opens in `into`, or, when `into` is gone or of
   * another kind, in the window of its kind used last, or a new one: beside
   * `opener`, in its group, when it is there, or last.
   */
  readonly openedByPerson: (
    ref: BrowserTabRef,
    kind: BrowserWindowKind,
    opener: BrowserTabRef | null,
    into: BrowserWindowId,
  ) => void;
  /** A tab of `kind` a page opened at a size of its own: alone, in a new window for it. Answers the window. */
  readonly openedAsPopup: (ref: BrowserTabRef, kind: BrowserWindowKind) => BrowserWindowId;
  /** Puts `ref` in front of its window: a collapsed group it is in opens. */
  readonly put: (ref: BrowserTabRef) => void;
  /**
   * Puts `ref` at `index` of its window, in `group`, one of that window's,
   * or in none, kept among the pinned tabs if it is one and after them if
   * not; a group's tabs stay together.
   */
  readonly move: (ref: BrowserTabRef, index: number, group: TabGroupId | null) => void;
  /**
   * Moves `ref` to `window`, or to a new window of its kind (`null`), at
   * `index` there or last, out of its group, where it comes in front. The
   * window it leaves shows its neighbour, as when it closes, and is gone if it
   * held no other tab. A window of another kind does not take it, nor one that
   * holds one tab (`holdsOne`) and has it already.
   */
  readonly moveTo: (
    ref: BrowserTabRef,
    window: BrowserWindowId | null,
    index: number | null,
  ) => void;
  /**
   * Moves `refs`, tabs of one kind, to `window`, or to a new window of their
   * kind (`null`), together in their order at `index` there or last, as
   * `moveTo` moves one: out of their groups, each on its side of the pinned
   * tabs, all of them selected and `front` in front. Answers the window they
   * went to, or `null` where they could not go: to another kind of window, or
   * to one that holds one tab (`holdsOne`).
   */
  readonly moveTabs: (
    refs: ReadonlyArray<BrowserTabRef>,
    window: BrowserWindowId | null,
    index: number | null,
    front: BrowserTabRef,
  ) => BrowserWindowId | null;
  /**
   * The window whose page holds the pointer of a tab dragged out of it, or
   * none (`null`): kept while its tabs are dragged elsewhere, to come back to
   * it, until the drag ends, which forgets it if it holds no tab then.
   */
  readonly hold: (window: BrowserWindowId | null) => void;
  /**
   * Moves the group `id` whole, its tabs in their order, to `index` of
   * `window`'s other tabs, after its pinned ones and never into another
   * group, or last; to a new window for `null`. In another window, its tab in
   * front there, else its first, comes in front, and the window it leaves
   * shows its neighbour, and is gone if it held nothing else. A window of
   * another kind does not take it, nor one that holds one tab. Answers that tab, or `null` when the group
   * stayed in its window, or is not there.
   */
  readonly moveGroup: (
    id: TabGroupId,
    window: BrowserWindowId | null,
    index: number | null,
  ) => BrowserTabRef | null;
  /**
   * Pins `ref`, last of its window's pinned tabs and out of its group, or
   * unpins it, first of the others.
   */
  readonly pin: (ref: BrowserTabRef, pinned: boolean) => void;
  /** `window`'s groups, in the order its strip shows them. */
  readonly groups: (window: BrowserWindowId) => ReadonlyArray<DesktopTabGroup>;
  /** What is known of the group `id`, as it is now. */
  readonly groupAt: (id: TabGroupId) => DesktopTabGroup | undefined;
  /** The tabs of the group `id`, in order. */
  readonly tabsOf: (id: TabGroupId) => ReadonlyArray<BrowserTabRef>;
  /**
   * Puts `ref` last of the group `into`, one of its window's, or in a new
   * group where it is, with the next color no group has; answers the group,
   * or null for a tab it cannot be in. A pinned tab is unpinned first, as in Chrome.
   */
  readonly group: (ref: BrowserTabRef, into: TabGroupId | null) => TabGroupId | null;
  /**
   * Puts `ref`, where it stands, in `group` as the app kept it from the last
   * run, or as it was closed, which comes back with its first tab: no longer
   * a saved group another group open already is.
   */
  readonly join: (ref: BrowserTabRef, group: DesktopTabGroup) => void;
  /**
   * Puts a bot's `ref` in the group it asked for: last of the first group of
   * that name in its window, whatever its case and accents, or in a new one
   * of that name where it is, in the bot's color, else the next color no
   * group has.
   */
  readonly joinNamed: (ref: BrowserTabRef, asked: BrowserTabGroupAsked) => void;
  /** Takes `ref` out of its group: it goes just after the group's tabs, or before them when first. */
  readonly ungroup: (ref: BrowserTabRef) => void;
  /**
   * Changes the group `id`. A collapsed group gives the front of its window
   * to the next tab outside it, or the one before; answers false, changing
   * nothing, when collapsing it leaves no tab to put in front.
   */
  readonly editGroup: (id: TabGroupId, change: GroupChange) => boolean;
  /** Ends the group `id`: its tabs stay, in no group. */
  readonly dissolve: (id: TabGroupId) => void;
  /** An id for a new group, never one in use. */
  readonly newGroupId: () => TabGroupId;
  /**
   * Makes the group `id` the saved group `saved`, or none (`null`); a group
   * that was that saved group is no longer, so it is open once.
   */
  readonly linkGroup: (id: TabGroupId, saved: SavedTabGroupId | null) => void;
  /** The page failed to load, or a new one is on its way (`null`). */
  readonly failed: (ref: BrowserTabRef, failed: FailedLoad | null) => void;
  /** The tab's page crashed, or it has one again (`null`). */
  readonly crashed: (ref: BrowserTabRef, crashed: Crashed | null) => void;
  /** The tab is opening `url`, which the person or a bot asked for, or no longer is (`null`). */
  readonly pending: (ref: BrowserTabRef, url: string | null) => void;
  /** The tab showed `url`, which is opened again if it closes. */
  readonly navigated: (ref: BrowserTabRef, url: string) => void;
  /** The tab draws the app's `page` while it is on its blank page; `null`, a new tab's. */
  readonly showPage: (ref: BrowserTabRef, page: BrowserInternalPage | null) => void;
  /** Finding in the page looks for `text` now; answers whether it looked for that already. */
  readonly find: (ref: BrowserTabRef, text: string) => boolean;
  /**
   * Forgets a closed tab, keeping one that went somewhere to open again in a
   * window of its kind, with its pages (`history`), unless its group was kept
   * whole as it closed. Answers the window it was in and whether it was in
   * front there, where another tab now is; `null` for a tab that was not here.
   */
  readonly closed: (
    ref: BrowserTabRef,
    history: TabHistory | null,
  ) => { readonly window: BrowserWindowId; readonly wasFront: boolean } | null;
  /**
   * The group `id` is closing whole: it is kept to open again as one, in a
   * window of its kind, with its tabs and their pages as `historyOf` tells
   * them now, and its tabs as they close are not kept on their own.
   */
  readonly closingGroup: (
    id: TabGroupId,
    historyOf: (ref: BrowserTabRef) => TabHistory | null,
  ) => void;
  /** The person put the shared `window` away with its tabs: it can be opened again, as a closed window. */
  readonly windowAway: (window: BrowserWindowId) => void;
  /** `window` opened again: it is no longer one to open. */
  readonly windowBack: (window: BrowserWindowId) => void;
  /** What can be opened again in a window of `kind`, the last closed first. */
  readonly recentlyClosed: (kind: BrowserWindowKind) => ReadonlyArray<Closed>;
  /** Takes `id`, or the last thing closed, from what can be opened again in a window of `kind`. */
  readonly reopen: (kind: BrowserWindowKind, id: string | null) => Closed | undefined;
  /** Keeps `closed`, the last closed first, as what an earlier launch could open again in a shared window. */
  readonly keepClosed: (closed: ReadonlyArray<ClosedBefore>) => void;
}

/**
 * The strips, with no window; `changed` is told whenever a tab moves, or what
 * it shows changes. `windowId` makes each new window's id, never one in use.
 */
export const makeStrip = (changed: () => void, windowId: () => BrowserWindowId): Strip => {
  const held = new Map<BrowserTabRef, Held>();
  const windows = new Map<BrowserWindowId, Window>();
  const groups = new Map<TabGroupId, HeldGroup>();
  /** The windows, the one used last first. */
  const recent: Array<BrowserWindowId> = [];
  /** What can be opened again, by the kind of window it was in, the last closed last. */
  const closedOnes: Record<BrowserWindowKind, Array<Closed>> = { shared: [], private: [] };
  /** The tabs of a group closing whole, kept with it rather than on their own. */
  const closingWhole = new Set<BrowserTabRef>();
  const closedId = () => Buffer.from(SecureRandom.randomBytesUnsafe(12)).toString("base64url");
  /** Keeps `entry` to open again in a window of `kind`, the oldest past what is kept forgotten. */
  const keep = (kind: BrowserWindowKind, entry: Closed) => {
    const kept = closedOnes[kind];
    kept.push(entry);
    kept.splice(0, Math.max(0, kept.length - CLOSED_KEPT));
  };
  /** A tab as it closes, or `null` for one that leaves nothing to open again. */
  const closedTab = (at: Held, asked: TabHistory | null): ClosedTab | null => {
    // A crashed tab has no page to ask: its pages are those it had as it crashed.
    const history = asked ?? at.crashed?.history ?? null;
    return at.url === "" && at.internal === null && history === null
      ? null
      : { url: at.url, internal: at.internal, pinned: at.pinned, history };
  };

  const pinned = (ref: BrowserTabRef) => held.get(ref)?.pinned === true;
  const groupOf = (ref: BrowserTabRef | null | undefined) =>
    ref === null || ref === undefined ? null : (held.get(ref)?.group ?? null);
  const folded = (ref: BrowserTabRef) => {
    const group = groupOf(ref);
    return group !== null && groups.get(group)?.collapsed === true;
  };
  /** The window the group `id` is in: its tabs'. */
  const windowOfGroup = (id: TabGroupId) => {
    for (const tab of held.values()) if (tab.group === id) return tab.window;
    return undefined;
  };

  const makeWindow = (
    kind: BrowserWindowKind,
    { app = null, popup = false }: Partial<Pick<Window, "app" | "popup">> = {},
  ) => {
    const id = windowId();
    windows.set(id, {
      kind,
      order: [],
      front: null,
      name: "",
      selected: new Set(),
      anchor: null,
      app,
      popup,
    });
    recent.unshift(id);
    return id;
  };

  /** The window of `kind` used last, of the browser: never one that holds one tab. */
  const lastOf = (kind: BrowserWindowKind) =>
    recent.find((id) => {
      const window = windows.get(id);
      return window?.kind === kind && !single(window);
    }) ?? null;

  /** Whether `id` takes a tab: a window of the browser, or one for one tab that holds none yet. */
  const takes = (id: BrowserWindowId) => {
    const window = windows.get(id);
    return window !== undefined && (!single(window) || window.order.length === 0);
  };

  const forget = (id: BrowserWindowId) => {
    const kind = windows.get(id)?.kind;
    windows.delete(id);
    const at = recent.indexOf(id);
    if (at !== -1) recent.splice(at, 1);
    dropWindowEntries(id);
    // The private windows' closed tabs go with the last of them: nothing of them is kept.
    if (kind === "private" && lastOf(kind) === null) closedOnes.private.length = 0;
  };

  /** `id` is no longer a window to open again. */
  const dropWindowEntries = (id: BrowserWindowId) => {
    const kept = closedOnes.shared;
    for (let index = kept.length - 1; index >= 0; index--) {
      const entry = kept[index];
      if (entry?.kind === "window" && entry.window === id) kept.splice(index, 1);
    }
  };

  /** The tab of `order` nearest `ref` that `skip` passes over: after it, else before it. */
  const nearest = (
    order: ReadonlyArray<BrowserTabRef>,
    ref: BrowserTabRef,
    skip: (each: BrowserTabRef) => boolean,
  ) => {
    const index = order.indexOf(ref);
    const after = order.slice(index + 1).find((each) => !skip(each));
    return after ?? order.slice(0, Math.max(0, index)).findLast((each) => !skip(each)) ?? null;
  };

  /** Opens the group `ref` is in, when it is collapsed: a tab in front is always seen. */
  const unfold = (ref: BrowserTabRef) => {
    const group = groupOf(ref);
    const at = group === null ? undefined : groups.get(group);
    if (at !== undefined) at.collapsed = false;
  };

  /** Puts `ref` in front of `window`, opening a collapsed group it is in. */
  const toFront = (window: Window, ref: BrowserTabRef) => {
    window.front = ref;
    unfold(ref);
  };

  /** The tabs selected in `window`, in its order: the tab in front alone, unless selected with others. */
  const selectedIn = (window: Window): ReadonlyArray<BrowserTabRef> => {
    const { front } = window;
    if (front === null) return [];
    if (!window.selected.has(front)) return [front];
    return window.order.filter((ref) => window.selected.has(ref));
  };

  /**
   * Puts the tabs selected with `ref` beside it, in their order and its
   * group, as a tab dragged with others takes them along: `ahead`, those that
   * were before it, just before it, and `behind` just after.
   */
  const gather = (
    window: Window,
    ref: BrowserTabRef,
    ahead: ReadonlyArray<BrowserTabRef>,
    behind: ReadonlyArray<BrowserTabRef>,
  ) => {
    const moving = new Set([...ahead, ...behind]);
    const group = groupOf(ref);
    for (const each of moving) {
      const at = held.get(each);
      if (at !== undefined && !at.pinned) at.group = group;
    }
    const rest = window.order.filter((each) => !moving.has(each));
    const at = rest.indexOf(ref);
    window.order.splice(
      0,
      window.order.length,
      ...rest.slice(0, at),
      ...ahead,
      ref,
      ...behind,
      ...rest.slice(at + 1),
    );
    settle(window);
  };

  /**
   * The pinned tabs first, then the others, each group's tabs together where
   * its first one is; and a group left with no tab, in any window, is gone.
   * The tab in front is always seen: one a collapsed group took gives the
   * front to the nearest tab shown, or, with none, opens its group.
   */
  const settle = (window: Window) => {
    const { order } = window;
    const sorted = order.filter(pinned);
    const placed = new Set<TabGroupId>();
    for (const ref of order) {
      if (pinned(ref)) continue;
      const group = groupOf(ref);
      if (group === null) sorted.push(ref);
      else if (!placed.has(group)) {
        placed.add(group);
        sorted.push(...order.filter((each) => !pinned(each) && groupOf(each) === group));
      }
    }
    order.splice(0, order.length, ...sorted);
    const live = new Set([...held.values()].map((tab) => tab.group));
    for (const id of groups.keys()) if (!live.has(id)) groups.delete(id);
    const { front } = window;
    if (front !== null && folded(front)) {
      const shown = nearest(order, front, folded);
      if (shown === null) unfold(front);
      else window.front = shown;
    }
  };

  const newGroupId = (): TabGroupId =>
    Buffer.from(SecureRandom.randomBytesUnsafe(12)).toString("base64url");

  /** `saved` for the group `id`, unless another group is that saved group: none then. */
  const savedFree = (id: TabGroupId, saved: SavedTabGroupId | null) =>
    saved !== null && [...groups.values()].some((each) => each.id !== id && each.saved === saved)
      ? null
      : saved;

  /** The next color no group has, or the next in turn once every one is used. */
  const nextColor = (): TabGroupColor => {
    const used = new Set([...groups.values()].map((group) => group.color));
    return (
      botColors.find((color) => !used.has(color)) ??
      botColors[groups.size % botColors.length] ??
      "slate"
    );
  };

  /** `ref` takes the group of `opener`, beside which it goes, as Chrome's tabs opened from a group do. */
  const joinOpener = (ref: BrowserTabRef, opener: BrowserTabRef | null) => {
    const at = held.get(ref);
    const group = groupOf(opener);
    if (at === undefined || group === null || at.pinned) return;
    if (windowOfGroup(group) === at.window) at.group = group;
  };

  /**
   * Puts `ref` last of the group `into`, one of its window's, or in a new
   * group where it is, named and colored as `made` says.
   */
  const putInGroup = (
    ref: BrowserTabRef,
    into: TabGroupId | null,
    made: () => Pick<DesktopTabGroup, "title" | "color">,
  ) => {
    const at = held.get(ref);
    const window = at === undefined ? undefined : windows.get(at.window);
    if (at === undefined || window === undefined) return null;
    if (into !== null && windowOfGroup(into) !== at.window) return null;
    const id = into ?? newGroupId();
    if (into === null) groups.set(id, { id, ...made(), collapsed: false, saved: null });
    const { order } = window;
    const was = order.indexOf(ref);
    const wasFront = window.front === ref;
    take(ref);
    at.pinned = false;
    at.group = id;
    // Last of the group it joins; the first tab of a new one stays where it was, after the pinned.
    const last = order.findLastIndex((each) => groupOf(each) === id);
    insert(ref, at.window, last === -1 ? was : last + 1);
    if (wasFront) toFront(window, ref);
    changed();
    return id;
  };

  /** The groups of `order`, in its order. */
  const groupsIn = (order: ReadonlyArray<BrowserTabRef>) => {
    const seen: Array<DesktopTabGroup> = [];
    for (const ref of order) {
      const group = groupOf(ref);
      const at = group === null ? undefined : groups.get(group);
      if (at !== undefined && !seen.some((each) => each.id === at.id)) seen.push({ ...at });
    }
    return seen;
  };

  /** Puts `ref`, in no order, at `index` of `id`'s, within its own side of the pinned ones. */
  const insert = (ref: BrowserTabRef, id: BrowserWindowId, index: number) => {
    const window = windows.get(id);
    const at = held.get(ref);
    if (window === undefined || at === undefined) return;
    const { order } = window;
    const pins = order.filter(pinned).length;
    const [lowest, highest] = at.pinned ? [0, pins] : [pins, order.length];
    order.splice(Math.min(highest, Math.max(lowest, Math.trunc(index))), 0, ref);
    at.window = id;
    settle(window);
  };

  /**
   * Takes `ref` out of its window's order. Where it was in front, the tab
   * after it that shows comes in front, or the one before it; else any, its
   * group opened. Answers whether it was in front.
   */
  const take = (ref: BrowserTabRef): boolean => {
    const at = held.get(ref);
    const window = at === undefined ? undefined : windows.get(at.window);
    if (window === undefined) return false;
    const { order } = window;
    const wasFront = window.front === ref;
    const next = wasFront
      ? (nearest(order, ref, folded) ?? nearest(order, ref, () => false))
      : null;
    const index = order.indexOf(ref);
    if (index !== -1) order.splice(index, 1);
    window.selected.delete(ref);
    if (!wasFront) return false;
    window.front = next;
    if (next !== null) unfold(next);
    return true;
  };

  /** The window a drag's pointer is held in, kept while it has no tab (`hold`). */
  let holding: BrowserWindowId | null = null;

  /** Forgets `id` once it holds no tab, unless a drag's pointer is held in it. */
  const dropIfEmpty = (id: BrowserWindowId) => {
    if (id !== holding && windows.get(id)?.order.length === 0) forget(id);
  };

  /** `moveTabs`, unannounced: what `moveTo` and `moveTabs` both do. */
  const moveTabs = (
    refs: ReadonlyArray<BrowserTabRef>,
    to: BrowserWindowId | null,
    index: number | null,
    front: BrowserTabRef,
  ): BrowserWindowId | null => {
    const tabs = refs.flatMap((ref) => {
      const at = held.get(ref);
      return at === undefined ? [] : [{ ref, at }];
    });
    const kind = tabs[0]?.at.kind;
    if (kind === undefined || tabs.some(({ at }) => at.kind !== kind)) return null;
    if (to !== null && windows.get(to)?.kind !== kind) return null;
    const id = to ?? makeWindow(kind);
    const window = windows.get(id);
    const arriving = tabs.filter(({ at }) => at.window !== id);
    if (
      window === undefined ||
      (arriving.length > 0 && !takes(id)) ||
      (single(window) && tabs.length > 1)
    )
      return null;
    const from = new Set(tabs.map(({ at }) => at.window));
    for (const { ref, at } of tabs) {
      take(ref);
      at.group = null;
    }
    let at = Math.max(0, index ?? window.order.length);
    for (const { ref } of tabs) {
      insert(ref, id, at);
      at = window.order.indexOf(ref) + 1;
    }
    toFront(window, tabs.some((tab) => tab.ref === front) ? front : (tabs[0]?.ref ?? front));
    window.selected = new Set(tabs.map(({ ref }) => ref));
    window.anchor = window.front;
    for (const each of from) {
      const left = windows.get(each);
      if (each !== id && left !== undefined) settle(left);
      if (each !== id) dropIfEmpty(each);
    }
    return id;
  };

  const add = (ref: BrowserTabRef, kind: BrowserWindowKind, window: BrowserWindowId) =>
    held.set(ref, {
      kind,
      pinned: false,
      group: null,
      failed: null,
      crashed: null,
      pending: null,
      url: "",
      finding: "",
      internal: null,
      window,
    });

  /** Where a new tab goes in `id`: just after its opener, or last. */
  const besideOpener = (id: BrowserWindowId, opener: BrowserTabRef | null) => {
    const order = windows.get(id)?.order ?? [];
    const after = opener === null ? -1 : order.indexOf(opener);
    return after === -1 ? order.length : after + 1;
  };

  const used = (id: BrowserWindowId) => {
    const at = recent.indexOf(id);
    if (at <= 0) return;
    recent.splice(at, 1);
    recent.unshift(id);
  };

  return {
    windows: () => [...windows.keys()],
    all: () => [...windows.values()].flatMap((window) => window.order),
    order: (id) => windows.get(id)?.order ?? [],
    front: (id) => windows.get(id)?.front ?? null,
    nameOf: (id) => windows.get(id)?.name ?? "",
    name: (id, name) => {
      const window = windows.get(id);
      if (window === undefined || window.name === name) return;
      window.name = name;
      changed();
    },
    windowOf: (ref) => held.get(ref)?.window,
    kindOf: (id) => windows.get(id)?.kind,
    byUse: () => [...recent],
    lastUsed: lastOf,
    newWindow: (kind) => makeWindow(kind),
    newAppWindow: (app) => makeWindow("shared", { app }),
    appOf: (id) => windows.get(id)?.app ?? null,
    isPopup: (id) => windows.get(id)?.popup === true,
    holdsOne: (id) => {
      const window = windows.get(id);
      return window !== undefined && single(window);
    },
    used,
    dropEmpty: (id) => {
      dropIfEmpty(id);
      changed();
    },
    at: (ref) => {
      const at = held.get(ref);
      if (at === undefined) return undefined;
      const { window: _window, ...tab } = at;
      return tab;
    },
    opened: (ref, kind, opener) => {
      const known = held.get(ref);
      // The person's own, already placed where they asked.
      if (known !== undefined) return;
      const near = opener === null ? undefined : held.get(opener);
      // A page opened from an app's or a pop-up goes to the browser, as in Chrome.
      const beside = near?.kind === kind && takes(near.window) ? near.window : undefined;
      const id = beside ?? lastOf(kind) ?? makeWindow(kind);
      add(ref, kind, id);
      joinOpener(ref, opener);
      insert(ref, id, besideOpener(id, beside === undefined ? null : opener));
      const window = windows.get(id);
      // A bot's new tab never takes the person's place from under them.
      if (window !== undefined && window.front === null) toFront(window, ref);
    },
    openedByPerson: (ref, kind, opener, asked) => {
      // A window closed while the tab opened leaves it to the one of its kind used last.
      // A window that holds one tab, and has it already, leaves it to the browser's.
      const into =
        windows.get(asked)?.kind === kind && takes(asked)
          ? asked
          : (lastOf(kind) ?? makeWindow(kind));
      // The browser may have told of it first: it goes where the person asked.
      const known = held.get(ref);
      if (known === undefined) add(ref, kind, into);
      else {
        const from = known.window;
        take(ref);
        known.window = into;
        if (from !== into) dropIfEmpty(from);
      }
      joinOpener(ref, opener);
      insert(ref, into, besideOpener(into, opener));
      const window = windows.get(into);
      if (window !== undefined && window.front === null) toFront(window, ref);
    },
    openedAsPopup: (ref, kind) => {
      const id = makeWindow(kind, { popup: true });
      add(ref, kind, id);
      insert(ref, id, 0);
      const window = windows.get(id);
      if (window !== undefined) toFront(window, ref);
      changed();
      return id;
    },
    put: (ref) => {
      const at = held.get(ref);
      const window = at === undefined ? undefined : windows.get(at.window);
      if (window === undefined) return;
      toFront(window, ref);
      window.selected = new Set([ref]);
      window.anchor = ref;
      changed();
    },
    selected: (id) => {
      const window = windows.get(id);
      return window === undefined ? [] : selectedIn(window);
    },
    select: (ref, how) => {
      const at = held.get(ref);
      const window = at === undefined ? undefined : windows.get(at.window);
      if (window === undefined) return;
      const now = selectedIn(window);
      const { order } = window;
      switch (how) {
        case "only":
          window.selected = new Set([ref]);
          window.anchor = ref;
          toFront(window, ref);
          break;
        case "keep":
          if (!now.includes(ref)) return;
          window.selected = new Set(now);
          toFront(window, ref);
          break;
        case "toggle": {
          if (!now.includes(ref)) {
            window.selected = new Set([...now, ref]);
            window.anchor = ref;
            toFront(window, ref);
            break;
          }
          // The last tab selected stays: one is always in front.
          if (now.length === 1) return;
          const rest = now.filter((each) => each !== ref);
          window.selected = new Set(rest);
          window.anchor = ref;
          if (window.front === ref) {
            // The selected tab nearest it comes in front, as in Chrome.
            const from = order.indexOf(ref);
            const next = rest.reduce((best, each) =>
              Math.abs(order.indexOf(each) - from) < Math.abs(order.indexOf(best) - from)
                ? each
                : best,
            );
            toFront(window, next);
          }
          break;
        }
        case "range": {
          const anchor =
            window.anchor !== null && order.includes(window.anchor) ? window.anchor : window.front;
          const from = order.indexOf(anchor ?? ref);
          const to = order.indexOf(ref);
          const [low, high] = from <= to ? [from, to] : [to, from];
          // Only the tabs shown: none of a collapsed group's.
          window.selected = new Set(
            order.slice(low, high + 1).filter((each) => each === ref || !folded(each)),
          );
          toFront(window, ref);
          break;
        }
      }
      changed();
    },
    move: (ref, index, group) => {
      const at = held.get(ref);
      if (at === undefined) return;
      const window = windows.get(at.window);
      if (window === undefined) return;
      const wasFront = window.front === ref;
      const selection = selectedIn(window);
      const place = selection.indexOf(ref);
      const joins = !at.pinned && group !== null && windowOfGroup(group) === at.window;
      at.group = joins ? group : null;
      take(ref);
      insert(ref, at.window, index);
      if (wasFront) toFront(window, ref);
      if (place !== -1 && selection.length > 1) {
        // Taken out above, so selected again.
        window.selected.add(ref);
        gather(window, ref, selection.slice(0, place), selection.slice(place + 1));
      }
      changed();
    },
    moveTo: (ref, to, index) => {
      if (moveTabs([ref], to, index, ref) !== null) changed();
    },
    moveTabs: (refs, to, index, front) => {
      const id = moveTabs(refs, to, index, front);
      if (id !== null) changed();
      return id;
    },
    hold: (id) => {
      const was = holding;
      holding = id;
      if (was !== null && was !== id) {
        dropIfEmpty(was);
        changed();
      }
    },
    moveGroup: (id, to, index) => {
      const from = windowOfGroup(id);
      const source = from === undefined ? undefined : windows.get(from);
      if (from === undefined || source === undefined) return null;
      const refs = source.order.filter((ref) => groupOf(ref) === id);
      const target = to ?? makeWindow(source.kind);
      const window = windows.get(target);
      // A group goes only to a window of its own kind, as a tab does, and none moves into a
      // window that holds one tab.
      if (
        window === undefined ||
        window.kind !== source.kind ||
        (target !== from && single(window))
      )
        return null;
      /** `refs` placed at `index` of `order`'s other tabs, after its pinned ones and past a group. */
      const placed = (order: ReadonlyArray<BrowserTabRef>) => {
        const rest = order.filter((ref) => !refs.includes(ref));
        let at = Math.min(rest.length, Math.max(rest.filter(pinned).length, index ?? rest.length));
        // Between two tabs of another group, it goes after that group.
        const split = groupOf(rest[at - 1]);
        if (split !== null && groupOf(rest[at]) === split) {
          at = rest.findLastIndex((ref) => groupOf(ref) === split) + 1;
        }
        return [...rest.slice(0, at), ...refs, ...rest.slice(at)];
      };
      if (target === from) {
        source.order.splice(0, source.order.length, ...placed(source.order));
        settle(source);
        changed();
        return null;
      }
      const shown = refs.find((ref) => ref === source.front) ?? refs[0] ?? null;
      for (const ref of refs) take(ref);
      for (const ref of refs) {
        const at = held.get(ref);
        if (at !== undefined) at.window = target;
      }
      window.order.splice(0, window.order.length, ...placed(window.order));
      settle(window);
      if (shown !== null) {
        toFront(window, shown);
        window.selected = new Set([shown]);
        window.anchor = shown;
      }
      settle(source);
      dropIfEmpty(from);
      changed();
      return shown;
    },
    pin: (ref, pinning) => {
      const at = held.get(ref);
      if (at === undefined || at.pinned === pinning) return;
      const window = windows.get(at.window);
      if (window === undefined) return;
      const wasFront = window.front === ref;
      take(ref);
      at.pinned = pinning;
      at.group = null;
      // Both ends meet at the line between the pinned tabs and the others.
      insert(ref, at.window, window.order.filter(pinned).length);
      if (wasFront) toFront(window, ref);
      changed();
    },
    groups: (id) => groupsIn(windows.get(id)?.order ?? []),
    groupAt: (id) => {
      const at = groups.get(id);
      return at === undefined ? undefined : { ...at };
    },
    tabsOf: (id) => {
      const window = windowOfGroup(id);
      const order = window === undefined ? [] : (windows.get(window)?.order ?? []);
      return order.filter((ref) => groupOf(ref) === id);
    },
    group: (ref, into) => putInGroup(ref, into, () => ({ title: "", color: nextColor() })),
    joinNamed: (ref, { name, color }) => {
      const window = held.get(ref)?.window;
      const order = window === undefined ? [] : (windows.get(window)?.order ?? []);
      // As a person reads a name: whatever its case and accents.
      const named = groupsIn(order).find(
        (group) => group.title.localeCompare(name, undefined, { sensitivity: "base" }) === 0,
      );
      putInGroup(ref, named?.id ?? null, () => ({ title: name, color: color ?? nextColor() }));
    },
    join: (ref, group) => {
      const at = held.get(ref);
      const window = at === undefined ? undefined : windows.get(at.window);
      if (at === undefined || window === undefined || at.pinned) return;
      // A group is one window's: one another window holds, as a file edited by hand may say, is not joined.
      const home = windowOfGroup(group.id);
      if (home !== undefined && home !== at.window) return;
      if (!groups.has(group.id)) {
        groups.set(group.id, { ...group, saved: savedFree(group.id, group.saved) });
      }
      at.group = group.id;
      settle(window);
    },
    ungroup: (ref) => {
      const at = held.get(ref);
      const group = groupOf(ref);
      const window = at === undefined ? undefined : windows.get(at.window);
      if (at === undefined || window === undefined || group === null) return;
      const { order } = window;
      const first = order.find((each) => groupOf(each) === group) === ref;
      const was = order.indexOf(ref);
      const wasFront = window.front === ref;
      at.group = null;
      take(ref);
      const last = order.findLastIndex((each) => groupOf(each) === group);
      // The first tab stays where it is, before the rest; any other goes after them.
      insert(ref, at.window, first || last === -1 ? was : last + 1);
      if (wasFront) toFront(window, ref);
      changed();
    },
    editGroup: (id, change) => {
      const at = groups.get(id);
      if (at === undefined) return true;
      const inWindow = windowOfGroup(id);
      const window = inWindow === undefined ? undefined : windows.get(inWindow);
      if (change.collapsed === true && !at.collapsed && window !== undefined) {
        const { front } = window;
        if (front !== null && groupOf(front) === id) {
          const next = nearest(window.order, front, (each) => groupOf(each) === id || folded(each));
          if (next === null) return false;
          window.front = next;
        }
      }
      if (change.title !== undefined) at.title = change.title;
      if (change.color !== undefined) at.color = change.color;
      if (change.collapsed !== undefined) at.collapsed = change.collapsed;
      changed();
      return true;
    },
    newGroupId,
    linkGroup: (id, saved) => {
      const at = groups.get(id);
      if (at === undefined || at.saved === saved) return;
      // A saved group is open once: the group that was it is no longer.
      if (saved !== null)
        for (const each of groups.values()) if (each.saved === saved) each.saved = null;
      at.saved = saved;
      changed();
    },
    dissolve: (id) => {
      for (const tab of held.values()) if (tab.group === id) tab.group = null;
      groups.delete(id);
      changed();
    },
    failed: (ref, failed) => {
      const at = held.get(ref);
      if (at === undefined || (at.failed === null && failed === null)) return;
      at.failed = failed;
      changed();
    },
    crashed: (ref, crashed) => {
      const at = held.get(ref);
      if (at === undefined || (at.crashed === null && crashed === null)) return;
      at.crashed = crashed;
      changed();
    },
    pending: (ref, url) => {
      const at = held.get(ref);
      if (at === undefined || at.pending === url) return;
      at.pending = url;
      changed();
    },
    navigated: (ref, url) => {
      const at = held.get(ref);
      if (at !== undefined) at.url = url;
    },
    showPage: (ref, page) => {
      const at = held.get(ref);
      if (at === undefined) return;
      at.internal = page;
      changed();
    },
    find: (ref, text) => {
      const at = held.get(ref);
      if (at === undefined) return false;
      const again = text !== "" && at.finding === text;
      at.finding = text;
      return again;
    },
    closed: (ref, history) => {
      const at = held.get(ref);
      if (at === undefined) return null;
      const window = windows.get(at.window);
      const index = window?.order.indexOf(ref) ?? -1;
      const group = at.group === null ? undefined : groups.get(at.group);
      const wasFront = take(ref);
      held.delete(ref);
      if (window !== undefined) settle(window);
      const tab = closedTab(at, history);
      if (!closingWhole.delete(ref) && tab !== null) {
        keep(at.kind, {
          kind: "tab",
          id: closedId(),
          window: at.window,
          index: Math.max(0, index),
          group: group === undefined ? null : { ...group, collapsed: false },
          tab,
        });
      }
      dropIfEmpty(at.window);
      return { window: at.window, wasFront };
    },
    closingGroup: (id, historyOf) => {
      const group = groups.get(id);
      const window = windowOfGroup(id);
      const kind = window === undefined ? undefined : windows.get(window)?.kind;
      const order = window === undefined ? [] : (windows.get(window)?.order ?? []);
      const refs = order.filter((ref) => groupOf(ref) === id);
      const [first] = refs;
      if (group === undefined || window === undefined || kind === undefined || first === undefined)
        return;
      for (const ref of refs) closingWhole.add(ref);
      const tabs = refs.flatMap((ref) => {
        const at = held.get(ref);
        return (at === undefined ? null : closedTab(at, historyOf(ref))) ?? [];
      });
      if (tabs.length === 0) return;
      keep(kind, {
        kind: "group",
        id: closedId(),
        window,
        index: order.indexOf(first),
        group: { ...group, collapsed: false },
        tabs,
      });
      changed();
    },
    windowAway: (id) => {
      const window = windows.get(id);
      // Only a shared window is put away: a private one's tabs close with it.
      if (window?.kind !== "shared" || window.order.length === 0) return;
      dropWindowEntries(id);
      keep("shared", { kind: "window", id: closedId(), window: id });
      changed();
    },
    windowBack: (id) => {
      const before = closedOnes.shared.length;
      dropWindowEntries(id);
      if (closedOnes.shared.length !== before) changed();
    },
    recentlyClosed: (kind) => closedOnes[kind].toReversed(),
    reopen: (kind, id) => {
      const kept = closedOnes[kind];
      const index = id === null ? kept.length - 1 : kept.findIndex((each) => each.id === id);
      if (index === -1) return undefined;
      const [entry] = kept.splice(index, 1);
      changed();
      return entry;
    },
    keepClosed: (kept) => {
      for (const entry of kept.toReversed()) {
        keep(
          "shared",
          entry.kind === "earlier"
            ? { ...entry, id: closedId() }
            : { ...entry, id: closedId(), window: null },
        );
      }
    },
  };
};
