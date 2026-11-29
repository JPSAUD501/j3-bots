// SPDX-License-Identifier: AGPL-3.0-or-later
import { useSyncExternalStore } from "react";

/**
 * Whether a conversation shows its browsing bar while a bot is on a tab:
 * on until the person closes the bar, or turns it off in Settings, for
 * every conversation on this device. Settings turns it on again.
 */

const KEY = "j3:browsing-bar";
const listeners = new Set<() => void>();

function read(): boolean {
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    // Storage can be unavailable; the bar shows.
    return true;
  }
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  // Another window of the app changed it.
  const stored = (event: StorageEvent) => {
    if (event.key === KEY) listener();
  };
  window.addEventListener("storage", stored);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", stored);
  };
};

export const useBrowsingBarShown = (): boolean => useSyncExternalStore(subscribe, read);

export function setBrowsingBarShown(shown: boolean) {
  try {
    if (shown) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, "off");
  } catch {
    // It is just not remembered, nor changed: the bar stays as it is.
  }
  for (const listener of listeners) listener();
}
