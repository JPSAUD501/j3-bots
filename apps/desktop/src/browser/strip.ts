// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserTabRef } from "@j3-bots/contracts";
import type { BrowserInternalPage } from "@j3-bots/desktop-bridge";

// The desktop's tabs as the browser's strip holds them: in what order, which
// one is in front, and the closed ones that can be opened again. Nothing here
// knows of a window: the app draws what this says, and changes a tab's
// record only through what this offers.
//
// The order holds one rule: the pinned tabs come first.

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

type Held = { -readonly [K in keyof StripTab]: StripTab[K] };

export interface Strip {
  /** Every tab, in the order the strip shows them. */
  readonly order: ReadonlyArray<BrowserTabRef>;
  /** The tab in front, if there is any. */
  readonly front: () => BrowserTabRef | null;
  /** What is known of `ref`, as it is now. */
  readonly at: (ref: BrowserTabRef) => StripTab | undefined;
  /**
   * A tab the browser opened: it sits beside its opener, after the pinned
   * tabs, or goes last, and takes the front only when no tab has it.
   */
  readonly opened: (ref: BrowserTabRef, isPrivate: boolean, opener: BrowserTabRef | null) => void;
  /** A tab the person opens: beside `opener` when there is one, or last. */
  readonly openedByPerson: (
    ref: BrowserTabRef,
    isPrivate: boolean,
    opener: BrowserTabRef | null,
  ) => void;
  /** Puts `ref` in front. */
  readonly put: (ref: BrowserTabRef) => void;
  /** Puts `ref` at `index`, kept among the pinned tabs if it is one and after them if not. */
  readonly move: (ref: BrowserTabRef, index: number) => void;
  /** Pins `ref`, last of the pinned tabs, or unpins it, first of the others. */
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
   * Forgets a closed tab, keeping a shared one to open again. Answers
   * whether it was in front, where another tab now is.
   */
  readonly closed: (ref: BrowserTabRef) => boolean;
  /** The address of the last closed tab, taken from those to open again. */
  readonly reopen: () => string | undefined;
  readonly canReopen: () => boolean;
}

/** The strip, empty; `changed` is told whenever a tab moves, or what it shows changes. */
export const makeStrip = (changed: () => void): Strip => {
  const held = new Map<BrowserTabRef, Held>();
  const order: Array<BrowserTabRef> = [];
  let front: BrowserTabRef | null = null;
  const reopenable: Array<string> = [];

  const pinned = (ref: BrowserTabRef) => held.get(ref)?.pinned === true;

  /** The pinned tabs first, each side in the order it had. */
  const settle = () => {
    const sorted = [...order.filter(pinned), ...order.filter((ref) => !pinned(ref))];
    order.splice(0, order.length, ...sorted);
  };

  /** Puts `ref`, out of the order, at `index`, within its own side of the pinned ones. */
  const insert = (ref: BrowserTabRef, index: number) => {
    const pins = order.filter(pinned).length;
    const [lowest, highest] = pinned(ref) ? [0, pins] : [pins, order.length];
    order.splice(Math.min(highest, Math.max(lowest, Math.trunc(index))), 0, ref);
    settle();
  };

  const take = (ref: BrowserTabRef) => {
    const index = order.indexOf(ref);
    if (index !== -1) order.splice(index, 1);
  };

  const add = (ref: BrowserTabRef, isPrivate: boolean) =>
    held.set(ref, {
      private: isPrivate,
      pinned: false,
      failed: null,
      pending: null,
      url: "",
      finding: "",
      internal: null,
    });

  /** Where a new tab goes: just after its opener, or last. */
  const besideOpener = (opener: BrowserTabRef | null) => {
    const after = opener === null ? -1 : order.indexOf(opener);
    return after === -1 ? order.length : after + 1;
  };

  return {
    order,
    front: () => front,
    at: (ref) => {
      const at = held.get(ref);
      return at === undefined ? undefined : { ...at };
    },
    opened: (ref, isPrivate, opener) => {
      if (held.has(ref)) {
        // The person's own, already placed where they asked.
        if (!order.includes(ref)) insert(ref, besideOpener(opener));
        return;
      }
      add(ref, isPrivate);
      insert(ref, besideOpener(opener));
      // A bot's new tab never takes the person's place from under them.
      front ??= ref;
    },
    openedByPerson: (ref, isPrivate, opener) => {
      // The browser may have told of it first: it goes where the person asked.
      if (!held.has(ref)) add(ref, isPrivate);
      take(ref);
      insert(ref, besideOpener(opener));
    },
    put: (ref) => {
      if (!held.has(ref)) return;
      front = ref;
      changed();
    },
    move: (ref, index) => {
      if (!held.has(ref)) return;
      take(ref);
      insert(ref, index);
      changed();
    },
    pin: (ref, pinning) => {
      const at = held.get(ref);
      if (at === undefined || at.pinned === pinning) return;
      take(ref);
      at.pinned = pinning;
      // Both ends meet at the line between the pinned tabs and the others.
      insert(ref, order.filter(pinned).length);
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
      held.delete(ref);
      const index = order.indexOf(ref);
      take(ref);
      const wasFront = at !== undefined && front === ref;
      // The tab after it comes in front, or the one before it when it was last.
      if (wasFront) front = order[Math.min(index, order.length - 1)] ?? null;
      if (at !== undefined && !at.private && at.url !== "") {
        reopenable.push(at.url);
        reopenable.splice(0, Math.max(0, reopenable.length - CLOSED_KEPT));
      }
      return wasFront;
    },
    reopen: () => reopenable.pop(),
    canReopen: () => reopenable.length > 0,
  };
};
