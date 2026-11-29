// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useSyncExternalStore } from "react";

/**
 * Whether the roster beside the conversation is folded to a rail of faces,
 * as the person left it: this browser's, remembered across restarts. A
 * phone, which shows the roster alone, has no rail.
 */
export interface SidebarChoice {
  /** The person folded the roster to its faces. */
  readonly collapsed: boolean;
}

const KEY = "j3:sidebar:collapsed";

const Flag = Schema.Literals(["true", "false"]);

function readFlag(key: string, fallback: boolean): boolean {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(key);
  } catch {
    // Storage can be unavailable (private windows, blocked site data): the default applies.
  }
  return Option.match(Schema.decodeUnknownOption(Flag)(raw), {
    onNone: () => fallback,
    onSome: (flag) => flag === "true",
  });
}

function writeFlag(key: string, value: boolean) {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    // The choice still applies to this page; it is just not remembered.
  }
}

const read = (): SidebarChoice => ({ collapsed: readFlag(KEY, false) });

let snapshot = read();
const listeners = new Set<() => void>();

function refresh() {
  snapshot = read();
  for (const listener of listeners) listener();
}

// Another page of this app, such as a second tab, folded or unfolded it.
window.addEventListener("storage", (event) => {
  if (event.key === KEY) refresh();
});

export function setSidebarCollapsed(collapsed: boolean) {
  writeFlag(KEY, collapsed);
  refresh();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useSidebarChoice(): SidebarChoice {
  return useSyncExternalStore(subscribe, () => snapshot);
}
