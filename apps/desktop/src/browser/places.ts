// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserTabRef } from "@j3-bots/contracts";
import type { BrowserInternalPage, BrowserPlace } from "@j3-bots/desktop-bridge";

// Where each of the desktop's tabs is: in which place, in what order, which
// one is in front of each place, and the closed ones that can be opened
// again. Nothing here knows of a window: the app draws what this says, and
// changes a tab's record only through what this offers.
//
// The order holds one rule: in every place, the pinned tabs come first. It is
// kept for the whole order at once, the pinned tabs of both places before
// every other, so a tab that changes place keeps it with nothing to mend.
//
// Each place also remembers where the tabs that left it were, among its own:
// one that comes back goes there, after the tab before it then that is there
// now, as near as the tabs there allow.

/** How many closed tabs can be opened again. */
const CLOSED_KEPT = 25;

/** A page that did not load: the address it was going to, and Chromium's network error. */
interface Failed {
  readonly url: string;
  readonly code: number;
  readonly error: string;
}

/** A tab the app shows, and what it knows of it beyond its page. */
interface PlacedTab {
  readonly place: BrowserPlace;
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

type Placed = { -readonly [K in keyof PlacedTab]: PlacedTab[K] };

export interface Places {
  /** Every tab, in the order the strips show them. */
  readonly order: ReadonlyArray<BrowserTabRef>;
  /** The tab in front of each place, if it has any. */
  readonly front: Readonly<Record<BrowserPlace, BrowserTabRef | null>>;
  /** What is known of `ref`, as it is now. */
  readonly at: (ref: BrowserTabRef) => PlacedTab | undefined;
  /** The place `ref` is in: beside the conversation, for a tab not placed yet. */
  readonly placeOf: (ref: BrowserTabRef) => BrowserPlace;
  /** The tabs of `place`, in order. */
  readonly inPlace: (place: BrowserPlace) => ReadonlyArray<BrowserTabRef>;
  /**
   * A tab the browser opened: it sits beside its opener, after the pinned
   * tabs, or goes last, and never takes the front from another.
   */
  readonly opened: (ref: BrowserTabRef, isPrivate: boolean, opener: BrowserTabRef | null) => void;
  /** A tab the person opens goes to the place they asked for, beside `opener` when there is one. */
  readonly openedInPlace: (
    ref: BrowserTabRef,
    isPrivate: boolean,
    place: BrowserPlace,
    opener: BrowserTabRef | null,
  ) => void;
  /**
   * Puts `ref` in `place`, in front there when `inFront`. One from the other
   * place goes back where it was there, or last, the first time it goes there.
   */
  readonly put: (ref: BrowserTabRef, place: BrowserPlace, inFront: boolean) => void;
  /**
   * Puts `ref` at `index` among `place`'s tabs, kept among the pinned tabs
   * if it is one and after them if not. One from the other place is in front there.
   */
  readonly move: (ref: BrowserTabRef, place: BrowserPlace, index: number) => void;
  /** Pins `ref`, last of its place's pinned tabs, or unpins it, first of the others. */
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
   * Forgets a closed tab, keeping a shared one to open again. Returns the
   * place it was in front of, where another tab now is, or null.
   */
  readonly closed: (ref: BrowserTabRef) => BrowserPlace | null;
  /** Every tab in the browser's window goes beside the conversation, as the window closes, as `put` puts it. */
  readonly windowClosed: () => void;
  /** The last closed tab, taken from those to open again. */
  readonly reopen: () => { readonly url: string; readonly place: BrowserPlace } | undefined;
  readonly canReopen: () => boolean;
}

/** The tabs' places, empty; `changed` is told whenever one moves, or what it shows changes. */
export const makePlaces = (changed: () => void): Places => {
  const placed = new Map<BrowserTabRef, Placed>();
  const order: Array<BrowserTabRef> = [];
  const front: Record<BrowserPlace, BrowserTabRef | null> = { panel: null, window: null };
  const reopenable: Array<{ readonly url: string; readonly place: BrowserPlace }> = [];
  /** Each place's tabs, in order, with the ones that left it still where they were. */
  const remembered: Record<BrowserPlace, Array<BrowserTabRef>> = { panel: [], window: [] };

  const placeOf = (ref: BrowserTabRef) => placed.get(ref)?.place ?? "panel";
  const pinned = (ref: BrowserTabRef) => placed.get(ref)?.pinned === true;
  const inPlace = (place: BrowserPlace) => order.filter((ref) => placeOf(ref) === place);

  /** The tab a place shows once `leaving` is no longer in front there. */
  const nextInFront = (place: BrowserPlace, leaving: BrowserTabRef) => {
    const here = order.filter((ref) => ref !== leaving && placeOf(ref) === place);
    const index = order.indexOf(leaving);
    return here.find((ref) => order.indexOf(ref) > index) ?? here.findLast(() => true) ?? null;
  };

  /**
   * Brings what each place remembers up to its tabs now: those there in their
   * order, each that left after the tab before it when it was last there, and
   * none that closed.
   */
  const remember = () => {
    for (const place of ["panel", "window"] as const) {
      const here = inPlace(place);
      const there = new Set(here);
      const away = new Map<BrowserTabRef | null, Array<BrowserTabRef>>();
      let before: BrowserTabRef | null = null;
      for (const ref of remembered[place]) {
        if (there.has(ref)) before = ref;
        else if (placed.has(ref)) away.set(before, [...(away.get(before) ?? []), ref]);
      }
      remembered[place] = [
        ...(away.get(null) ?? []),
        ...here.flatMap((ref) => [ref, ...(away.get(ref) ?? [])]),
      ];
    }
  };

  /** The pinned tabs first, each side in the order it had. */
  const settle = () => {
    const sorted = [...order.filter(pinned), ...order.filter((ref) => !pinned(ref))];
    order.splice(0, order.length, ...sorted);
    remember();
  };

  /**
   * Puts `ref`, out of the order, at `index` among `place`'s tabs, within
   * its own side of the pinned ones.
   */
  const insert = (ref: BrowserTabRef, place: BrowserPlace, index: number) => {
    const here = inPlace(place);
    const pins = here.filter(pinned).length;
    const [lowest, highest] = pinned(ref) ? [0, pins] : [pins, here.length];
    const at = Math.min(highest, Math.max(lowest, Math.trunc(index)));
    const before = here[at];
    if (before !== undefined) order.splice(order.indexOf(before), 0, ref);
    else {
      const last = here.at(-1);
      order.splice(last === undefined ? order.length : order.indexOf(last) + 1, 0, ref);
    }
    settle();
  };

  const take = (ref: BrowserTabRef) => {
    const index = order.indexOf(ref);
    if (index !== -1) order.splice(index, 1);
  };

  /**
   * Moves `ref` to `place`: where it was there, just after the tab before it
   * then that is there now, or first; last when it never was there.
   */
  const comeBack = (ref: BrowserTabRef, at: Placed, place: BrowserPlace) => {
    relocate(ref, at, place);
    take(ref);
    const here = inPlace(place);
    const there = new Set(here);
    const kept = remembered[place];
    const was = kept.indexOf(ref);
    const before = kept.slice(0, Math.max(0, was)).findLast((each) => there.has(each));
    insert(
      ref,
      place,
      was === -1 ? here.length : before === undefined ? 0 : here.indexOf(before) + 1,
    );
  };

  /** Leaves `ref`'s place for `place`; the place it leaves shows another in front. */
  const relocate = (ref: BrowserTabRef, at: Placed, place: BrowserPlace) => {
    const was = at.place;
    if (was === place) return;
    if (front[was] === ref) front[was] = nextInFront(was, ref);
    at.place = place;
  };

  const add = (ref: BrowserTabRef, isPrivate: boolean, place: BrowserPlace) => {
    const at: Placed = {
      place,
      private: isPrivate,
      pinned: false,
      failed: null,
      pending: null,
      url: "",
      finding: "",
      internal: null,
    };
    placed.set(ref, at);
    return at;
  };

  /** Where a new tab goes in `place`: just after its opener there, or last. */
  const besideOpener = (place: BrowserPlace, opener: BrowserTabRef | null) => {
    const here = inPlace(place);
    const after = opener === null ? -1 : here.indexOf(opener);
    return after === -1 ? here.length : after + 1;
  };

  return {
    order,
    front,
    at: (ref) => {
      const at = placed.get(ref);
      return at === undefined ? undefined : { ...at };
    },
    placeOf,
    inPlace,
    opened: (ref, isPrivate, opener) => {
      if (placed.has(ref)) {
        // The person's own, already placed where they asked.
        if (!order.includes(ref)) insert(ref, placeOf(ref), besideOpener(placeOf(ref), opener));
        return;
      }
      const place = opener === null ? "panel" : placeOf(opener);
      add(ref, isPrivate, place);
      insert(ref, place, besideOpener(place, opener));
      // A bot's new tab never takes the person's place from under them.
      if (front[place] === null) front[place] = ref;
    },
    openedInPlace: (ref, isPrivate, place, opener) => {
      const known = placed.get(ref);
      if (known === undefined) {
        add(ref, isPrivate, place);
        insert(ref, place, besideOpener(place, opener));
        return;
      }
      // The browser told of it first: it goes where the person asked.
      relocate(ref, known, place);
      take(ref);
      insert(ref, place, besideOpener(place, opener));
    },
    put: (ref, place, inFront) => {
      const at = placed.get(ref);
      if (at === undefined) return;
      if (at.place !== place) comeBack(ref, at, place);
      if (inFront || front[place] === null) front[place] = ref;
      changed();
    },
    move: (ref, place, index) => {
      const at = placed.get(ref);
      if (at === undefined) return;
      const from = at.place;
      relocate(ref, at, place);
      take(ref);
      insert(ref, place, index);
      if (from !== place || front[place] === null) front[place] = ref;
      changed();
    },
    pin: (ref, pinning) => {
      const at = placed.get(ref);
      if (at === undefined || at.pinned === pinning) return;
      take(ref);
      at.pinned = pinning;
      // Both ends meet at the line between the pinned tabs and the others.
      insert(ref, at.place, inPlace(at.place).filter(pinned).length);
      changed();
    },
    failed: (ref, failed) => {
      const at = placed.get(ref);
      if (at === undefined || (at.failed === null && failed === null)) return;
      at.failed = failed;
      changed();
    },
    pending: (ref, url) => {
      const at = placed.get(ref);
      if (at === undefined || at.pending === url) return;
      at.pending = url;
      changed();
    },
    navigated: (ref, url) => {
      const at = placed.get(ref);
      if (at !== undefined) at.url = url;
    },
    showPage: (ref, page) => {
      const at = placed.get(ref);
      if (at === undefined) return;
      at.internal = page;
      changed();
    },
    find: (ref, text) => {
      const at = placed.get(ref);
      if (at === undefined) return false;
      const again = text !== "" && at.finding === text;
      at.finding = text;
      return again;
    },
    closed: (ref) => {
      const at = placed.get(ref);
      placed.delete(ref);
      let leftFront: BrowserPlace | null = null;
      if (at !== undefined && front[at.place] === ref) {
        front[at.place] = nextInFront(at.place, ref);
        leftFront = at.place;
      }
      take(ref);
      remember();
      if (at !== undefined && !at.private && at.url !== "") {
        reopenable.push({ url: at.url, place: at.place });
        reopenable.splice(0, Math.max(0, reopenable.length - CLOSED_KEPT));
      }
      return leftFront;
    },
    windowClosed: () => {
      for (const ref of inPlace("window")) {
        const at = placed.get(ref);
        if (at !== undefined) comeBack(ref, at, "panel");
      }
      front.window = null;
      front.panel ??= order.find((ref) => placeOf(ref) === "panel") ?? null;
    },
    reopen: () => reopenable.pop(),
    canReopen: () => reopenable.length > 0,
  };
};
