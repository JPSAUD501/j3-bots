// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ConnectionState } from "@j3-bots/client-runtime";
import {
  normalizePairingCode,
  PAIRING_PATH,
  PairingCode,
  PairingLink,
} from "@j3-bots/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { createContext } from "react";

const decodeLink = Schema.decodeUnknownOption(PairingLink);

/**
 * The code of the pairing link this page was opened at (`<origin>/pair#<code>`,
 * as a phone's camera opens a QR code), or null. A page at `/pair` leaves it
 * at once for the app's root, so the code leaves the address bar and the
 * tab's back and forward history, and is not bookmarked or shared with the
 * page's address; a code that is not a whole link is dropped. Taken before the
 * router reads the address, so it never routes `/pair`. The root is given
 * whole: `replaceState` refuses a path such as `//x` as another origin.
 */
export function takePairingCode(
  href: string,
  history: Pick<History, "state" | "replaceState">,
): PairingCode | null {
  const root = new URL(href);
  if (root.pathname !== PAIRING_PATH) return null;
  const link = decodeLink(href);
  root.pathname = "/";
  root.search = "";
  root.hash = "";
  history.replaceState(history.state, "", root.href);
  return Option.match(link, { onNone: () => null, onSome: ({ code }) => code });
}

/** The path of the page that sets up the Android app on a phone, with the code as the fragment. */
export const ANDROID_SETUP_PATH = "/setup/android";

const decodeCode = Schema.decodeUnknownOption(PairingCode);

/**
 * The code the Android setup page was opened with (`<origin>/setup/android#<code>`,
 * from a QR code or from the app's link where the app is not installed), or
 * null. The page stays, without its fragment, so the code leaves the address
 * bar and the tab's history; a fragment that is not a code is dropped too.
 */
export function takeAndroidSetupCode(
  href: string,
  history: Pick<History, "state" | "replaceState">,
): PairingCode | null {
  const url = new URL(href);
  if (url.pathname !== ANDROID_SETUP_PATH) return null;
  const code = Option.getOrNull(decodeCode(normalizePairingCode(url.hash.slice(1))));
  if (url.hash !== "" || url.search !== "") {
    url.hash = "";
    url.search = "";
    history.replaceState(history.state, "", url.href);
  }
  return code;
}

/**
 * The code of a pairing link, and, in the desktop app, the name the operator
 * gave this device when they already confirmed pairing with it ("Connect to
 * this server?" before the app kept the server), or null while they have not.
 */
export interface LinkedPairing {
  readonly code: PairingCode;
  readonly confirmedName: string | null;
}

/**
 * The pairing a link opened this page with, or, in the desktop app, the
 * latest one the operator followed, for the pairing screen to start with. It
 * never pairs by itself: the operator still presses Pair, or confirmed it.
 */
export interface LinkedCode {
  /** The pairing, or null once it was dropped or when the page had none. */
  readonly current: () => LinkedPairing | null;
  /** Calls `listener` when the pairing changes; returns what stops that. */
  readonly subscribe: (listener: () => void) => () => void;
  /** Starts the pairing screen with `pairing` instead, as when a later link brings one. */
  readonly offer: (pairing: LinkedPairing) => void;
  /** Drops the pairing, as when the operator says not now. */
  readonly drop: () => void;
  /**
   * Drops the pairing once the connection is `connected`: the code is for
   * pairing this browser, and it is connected, paired already when the link
   * was opened or by this code. Any other state keeps it, `connecting` above
   * all: a browser that holds a credential the server no longer accepts, as
   * after a reinstall or a revocation, connects before it learns that and
   * shows the pairing screen.
   */
  readonly follow: (connection: ConnectionState) => void;
}

/**
 * `pairing`, or the one `offer` gives later, until it is dropped: once the
 * browser is connected (`follow`), and once the page is put aside
 * (`pagehide`), as when the operator leaves it for another page before
 * pressing Pair. A page the back/forward cache restores
 * keeps everything it held, so without this, Back would bring the unused code
 * back into the form. Listeners are told at once, and React commits what
 * they change in the microtask that runs as the event's listener returns,
 * before the page is put away.
 */
export function linkedCode(
  pairing: LinkedPairing | null,
  page: Pick<EventTarget, "addEventListener" | "removeEventListener">,
): LinkedCode {
  let current: LinkedPairing | null = null;
  const listeners = new Set<() => void>();
  const set = (next: LinkedPairing | null) => {
    if (current === next) return;
    if (current === null) page.addEventListener("pagehide", drop);
    if (next === null) page.removeEventListener("pagehide", drop);
    current = next;
    for (const listener of listeners) listener();
  };
  const drop = () => set(null);
  set(pairing);
  return {
    current: () => current,
    offer: set,
    drop,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    follow: (connection) => {
      if (connection._tag === "connected") drop();
    },
  };
}

/** This page's `LinkedCode`: none, unless `main.tsx` gives the page's own. */
export const LinkedPairingCode = createContext<LinkedCode>(linkedCode(null, new EventTarget()));
