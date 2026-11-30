// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserTabRef } from "@j3-bots/contracts";
import type { BrowserInternalPage, BrowserWindowId } from "@j3-bots/desktop-bridge";

// The desktop's tabs as the browser's windows hold them (decision 0142):
// which window each is in, in what order, which one is in front of each
// window, which window the person used last, and the closed tabs that can be
// opened again. A window here is its strip of tabs, open on the screen or put
// away: nothing here knows of either. The app draws what this says, and
// changes a tab's record only through what this offers.
//
// Each window's order holds one rule: its pinned tabs come first. A window
// lives while it holds a tab: one whose last tab closes, or goes to another
// window, is gone.

/** How many closed tabs can be opened again. */
const CLOSED_KEPT = 25;

/** A page that did not load: the address it was going to, and Chromium's network error. */
interface Failed {
  readonly url: string;
  readonly code: number;
  readonly error: string;
}

/** A tab the app shows, and what it knows of it beyond its page. */
interface StripTab {
  /** A private tab is never opened again once closed: it leaves nothing behind. */
  readonly private: boolean;
  readonly pinned: boolean;
  /** The page that failed to load, for the tab to say why and to try again. */
  readonly failed: Failed | null;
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

/** A window's strip: its tabs in order, and the one in front. */
interface Window {
  readonly order: Array<BrowserTabRef>;
  front: BrowserTabRef | null;
}

export interface Strip {
  /** Every window, in the order they were made. */
  readonly windows: () => ReadonlyArray<BrowserWindowId>;
  /** Every tab, window by window, each window's in its strip's order. */
  readonly all: () => ReadonlyArray<BrowserTabRef>;
  /** `window`'s tabs in its strip's order: none for a window that is gone. */
  readonly order: (window: BrowserWindowId) => ReadonlyArray<BrowserTabRef>;
  /** The tab in front in `window`, if it has any. */
  readonly front: (window: BrowserWindowId) => BrowserTabRef | null;
  /** The window `ref` is in. */
  readonly windowOf: (ref: BrowserTabRef) => BrowserWindowId | undefined;
  /** Every window, the one used last first. */
  readonly byUse: () => ReadonlyArray<BrowserWindowId>;
  /** The window the person used last, where a tab from nowhere in particular goes; `null` with none. */
  readonly lastUsed: () => BrowserWindowId | null;
  /** A new window with no tab yet, the one used last; it is gone if it gets none. */
  readonly newWindow: () => BrowserWindowId;
  /** The person used `window`: it is the one used last. */
  readonly used: (window: BrowserWindowId) => void;
  /** Forgets `window` if it holds no tab, as one whose first tab never came. */
  readonly dropEmpty: (window: BrowserWindowId) => void;
  /** What is known of `ref`, as it is now. */
  readonly at: (ref: BrowserTabRef) => StripTab | undefined;
  /**
   * A tab the browser opened: it sits beside its opener, in the opener's
   * window, after the pinned tabs, or goes last in the window used last, or
   * in a new one when there is none; it takes the front only where no tab has it.
   */
  readonly opened: (ref: BrowserTabRef, isPrivate: boolean, opener: BrowserTabRef | null) => void;
  /**
   * A tab the person opens in `into`, or in the window used last when `into`
   * is gone: beside `opener` when it is there, or last.
   */
  readonly openedByPerson: (
    ref: BrowserTabRef,
    isPrivate: boolean,
    opener: BrowserTabRef | null,
    into: BrowserWindowId,
  ) => void;
  /** Puts `ref` in front of its window. */
  readonly put: (ref: BrowserTabRef) => void;
  /** Puts `ref` at `index` of its window, kept among the pinned tabs if it is one and after them if not. */
  readonly move: (ref: BrowserTabRef, index: number) => void;
  /**
   * Moves `ref` to `window`, or to a new window (`null`), at `index` there or
   * last, where it comes in front. The window it leaves shows its neighbour,
   * as when it closes, and is gone if it held no other tab.
   */
  readonly moveTo: (
    ref: BrowserTabRef,
    window: BrowserWindowId | null,
    index: number | null,
  ) => void;
  /** Pins `ref`, last of its window's pinned tabs, or unpins it, first of the others. */
  readonly pin: (ref: BrowserTabRef, pinned: boolean) => void;
  /** The page failed to load, or a new one is on its way (`null`). */
  readonly failed: (ref: BrowserTabRef, failed: Failed | null) => void;
  /** The tab is opening `url`, which the person or a bot asked for, or no longer is (`null`). */
  readonly pending: (ref: BrowserTabRef, url: string | null) => void;
  /** The tab showed `url`, which is opened again if it closes. */
  readonly navigated: (ref: BrowserTabRef, url: string) => void;
  /** The tab draws the app's `page` while it is on its blank page. */
  readonly showPage: (ref: BrowserTabRef, page: BrowserInternalPage) => void;
  /** Finding in the page looks for `text` now; answers whether it looked for that already. */
  readonly find: (ref: BrowserTabRef, text: string) => boolean;
  /**
   * Forgets a closed tab, keeping a shared one to open again. Answers the
   * window it was in and whether it was in front there, where another tab
   * now is; `null` for a tab that was not here.
   */
  readonly closed: (
    ref: BrowserTabRef,
  ) => { readonly window: BrowserWindowId; readonly wasFront: boolean } | null;
  /** The address of the last closed tab, taken from those to open again. */
  readonly reopen: () => string | undefined;
  readonly canReopen: () => boolean;
}

/**
 * The strips, with no window; `changed` is told whenever a tab moves, or what
 * it shows changes. `windowId` makes each new window's id, never one in use.
 */
export const makeStrip = (changed: () => void, windowId: () => BrowserWindowId): Strip => {
  const held = new Map<BrowserTabRef, Held>();
  const windows = new Map<BrowserWindowId, Window>();
  /** The windows, the one used last first. */
  const recent: Array<BrowserWindowId> = [];
  const reopenable: Array<string> = [];

  const pinned = (ref: BrowserTabRef) => held.get(ref)?.pinned === true;

  const makeWindow = () => {
    const id = windowId();
    windows.set(id, { order: [], front: null });
    recent.unshift(id);
    return id;
  };

  const forget = (id: BrowserWindowId) => {
    windows.delete(id);
    const at = recent.indexOf(id);
    if (at !== -1) recent.splice(at, 1);
  };

  /** The pinned tabs first, each side in the order it had. */
  const settle = (order: Array<BrowserTabRef>) => {
    const sorted = [...order.filter(pinned), ...order.filter((ref) => !pinned(ref))];
    order.splice(0, order.length, ...sorted);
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
    settle(order);
    at.window = id;
  };

  /**
   * Takes `ref` out of its window's order. Where it was in front, the tab
   * after it comes in front, or the one before it when it was last. Answers
   * whether it was in front.
   */
  const take = (ref: BrowserTabRef): boolean => {
    const at = held.get(ref);
    const window = at === undefined ? undefined : windows.get(at.window);
    if (window === undefined) return false;
    const { order } = window;
    const index = order.indexOf(ref);
    if (index !== -1) order.splice(index, 1);
    if (window.front !== ref) return false;
    window.front = order[Math.min(index, order.length - 1)] ?? null;
    return true;
  };

  /** Forgets `id` once it holds no tab. */
  const dropIfEmpty = (id: BrowserWindowId) => {
    if (windows.get(id)?.order.length === 0) forget(id);
  };

  const add = (ref: BrowserTabRef, isPrivate: boolean, window: BrowserWindowId) =>
    held.set(ref, {
      private: isPrivate,
      pinned: false,
      failed: null,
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
    windowOf: (ref) => held.get(ref)?.window,
    byUse: () => [...recent],
    lastUsed: () => recent[0] ?? null,
    newWindow: makeWindow,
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
    opened: (ref, isPrivate, opener) => {
      const known = held.get(ref);
      // The person's own, already placed where they asked.
      if (known !== undefined) return;
      const beside = opener === null ? undefined : held.get(opener)?.window;
      const id = beside ?? recent[0] ?? makeWindow();
      add(ref, isPrivate, id);
      insert(ref, id, besideOpener(id, beside === undefined ? null : opener));
      const window = windows.get(id);
      // A bot's new tab never takes the person's place from under them.
      if (window !== undefined) window.front ??= ref;
    },
    openedByPerson: (ref, isPrivate, opener, asked) => {
      // A window closed while the tab opened leaves it to the one used last.
      const into = windows.has(asked) ? asked : (recent[0] ?? makeWindow());
      // The browser may have told of it first: it goes where the person asked.
      const known = held.get(ref);
      if (known === undefined) add(ref, isPrivate, into);
      else {
        const from = known.window;
        take(ref);
        if (from !== into) dropIfEmpty(from);
      }
      insert(ref, into, besideOpener(into, opener));
      const window = windows.get(into);
      if (window !== undefined) window.front ??= ref;
    },
    put: (ref) => {
      const at = held.get(ref);
      const window = at === undefined ? undefined : windows.get(at.window);
      if (window === undefined) return;
      window.front = ref;
      changed();
    },
    move: (ref, index) => {
      const at = held.get(ref);
      if (at === undefined) return;
      const window = windows.get(at.window);
      if (window === undefined) return;
      const wasFront = window.front === ref;
      take(ref);
      insert(ref, at.window, index);
      if (wasFront) window.front = ref;
      changed();
    },
    moveTo: (ref, to, index) => {
      const at = held.get(ref);
      if (at === undefined) return;
      const id = to ?? makeWindow();
      const window = windows.get(id);
      if (window === undefined) return;
      const from = at.window;
      take(ref);
      insert(ref, id, index ?? window.order.length);
      window.front = ref;
      if (from !== id) dropIfEmpty(from);
      changed();
    },
    pin: (ref, pinning) => {
      const at = held.get(ref);
      if (at === undefined || at.pinned === pinning) return;
      const window = windows.get(at.window);
      if (window === undefined) return;
      const wasFront = window.front === ref;
      take(ref);
      at.pinned = pinning;
      // Both ends meet at the line between the pinned tabs and the others.
      insert(ref, at.window, window.order.filter(pinned).length);
      if (wasFront) window.front = ref;
      changed();
    },
    failed: (ref, failed) => {
      const at = held.get(ref);
      if (at === undefined || (at.failed === null && failed === null)) return;
      at.failed = failed;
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
    closed: (ref) => {
      const at = held.get(ref);
      if (at === undefined) return null;
      const wasFront = take(ref);
      held.delete(ref);
      dropIfEmpty(at.window);
      if (!at.private && at.url !== "") {
        reopenable.push(at.url);
        reopenable.splice(0, Math.max(0, reopenable.length - CLOSED_KEPT));
      }
      return { window: at.window, wasFront };
    },
    reopen: () => reopenable.pop(),
    canReopen: () => reopenable.length > 0,
  };
};
