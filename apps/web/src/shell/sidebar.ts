// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useSyncExternalStore } from "react";

/**
 * Whether the roster beside the conversation is folded to a rail of faces,
 * as the person left it, and whether it folds by itself while a browser is
 * open beside the conversation. Both are this browser's, remembered across
 * restarts; a phone, which shows the roster alone, has no rail.
 */
export interface SidebarChoice {
  /** The person folded the roster to its faces. */
  readonly collapsed: boolean;
  /** The roster folds while a browser is beside the conversation. On unless turned off. */
  readonly autoCollapse: boolean;
}

const KEYS = {
  collapsed: "j3:sidebar:collapsed",
  autoCollapse: "j3:sidebar:auto-collapse",
} as const;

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

const read = (): SidebarChoice => ({
  collapsed: readFlag(KEYS.collapsed, false),
  autoCollapse: readFlag(KEYS.autoCollapse, true),
});

let snapshot = read();
const listeners = new Set<() => void>();

function refresh() {
  snapshot = read();
  for (const listener of listeners) listener();
}

// Another page of this app, such as a second tab, folded or unfolded it.
window.addEventListener("storage", (event) => {
  if (event.key === KEYS.collapsed || event.key === KEYS.autoCollapse) refresh();
});

export function setSidebarCollapsed(collapsed: boolean) {
  writeFlag(KEYS.collapsed, collapsed);
  refresh();
}

export function setSidebarAutoCollapse(autoCollapse: boolean) {
  writeFlag(KEYS.autoCollapse, autoCollapse);
  refresh();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useSidebarChoice(): SidebarChoice {
  return useSyncExternalStore(subscribe, () => snapshot);
}

/**
 * What the person chose for the roster while one opening of the browser
 * stands beside the conversation: it holds for that opening only.
 */
export interface BesideChoice {
  /** Which opening of the browser it was made in (`Shell`'s count of them). */
  readonly opening: number;
  readonly collapsed: boolean;
}

/**
 * Whether the roster shows as a rail. With a browser beside the conversation
 * and the setting on, it folds, unless the person unfolded it during this
 * opening; once the browser closes, it is as the person left it.
 */
export function sidebarCollapsed(
  choice: SidebarChoice,
  beside: { readonly opening: number } | null,
  besideChoice: BesideChoice | null,
): boolean {
  if (beside === null || !choice.autoCollapse) return choice.collapsed;
  if (besideChoice !== null && besideChoice.opening === beside.opening) {
    return besideChoice.collapsed;
  }
  return true;
}
