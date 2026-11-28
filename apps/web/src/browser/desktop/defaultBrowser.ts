// SPDX-License-Identifier: AGPL-3.0-or-later
import type { DefaultBrowserState } from "@j3-bots/desktop-bridge/browserImport";
import { useEffect, useSyncExternalStore } from "react";
import type { DesktopDefaultBrowser } from "../../live/desktopImport";

// The app as the system's web browser, and whether links in conversations
// open in its browser, as every part of the page sees it: Settings, which
// changes it, and the conversation, whose links follow it.

let known: DefaultBrowserState | null = null;
let asked = false;
const listeners = new Set<() => void>();

const tell = (state: DefaultBrowserState | null) => {
  if (state === null) return state;
  known = state;
  for (const listener of listeners) listener();
  return state;
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** What the page does with the app as the system's web browser. */
export interface DefaultBrowserHandle {
  /** The state the app last told; `null` until it has. */
  readonly state: DefaultBrowserState | null;
  /** Asks again, as when Settings opens: the person may have changed it in the system's settings. */
  readonly refresh: () => void;
  readonly make: () => Promise<DefaultBrowserState | null>;
  readonly setOpenLinks: (on: boolean) => Promise<DefaultBrowserState | null>;
}

/** The app as the system's web browser, read once for the page; `null` in a browser. */
export function useDefaultBrowser(
  bridge: DesktopDefaultBrowser | null,
): DefaultBrowserHandle | null {
  const state = useSyncExternalStore(subscribe, () => known);
  useEffect(() => {
    if (bridge === null || asked) return;
    asked = true;
    void bridge.state().then(tell);
  }, [bridge]);
  if (bridge === null) return null;
  return {
    state,
    refresh: () => void bridge.state().then(tell),
    make: () => bridge.make().then(tell),
    setOpenLinks: (on) => bridge.setOpenLinks(on).then(tell),
  };
}
