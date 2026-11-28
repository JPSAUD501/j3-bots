// SPDX-License-Identifier: AGPL-3.0-or-later
import { useSyncExternalStore } from "react";

/**
 * Whether the person keeps the bookmarks bar shown on every page, as they
 * last left it with Ctrl+Shift+B: in both of the browser's places, and kept
 * between launches. Shown until they hide it; a new tab shows it either way.
 */

const KEY = "j3:bookmarks-bar";
const listeners = new Set<() => void>();

function read(): boolean {
  try {
    return localStorage.getItem(KEY) !== "hidden";
  } catch {
    // Storage can be unavailable; the bar is shown.
    return true;
  }
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  // The other of the browser's windows changed it.
  const stored = (event: StorageEvent) => {
    if (event.key === KEY) listener();
  };
  window.addEventListener("storage", stored);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", stored);
  };
};

export const useBarShown = (): boolean => useSyncExternalStore(subscribe, read);

export function toggleBarShown() {
  try {
    if (read()) localStorage.setItem(KEY, "hidden");
    else localStorage.removeItem(KEY);
  } catch {
    // It is just not remembered, nor changed: the bar stays as it is.
  }
  for (const listener of listeners) listener();
}
