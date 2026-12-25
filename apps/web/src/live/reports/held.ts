// SPDX-License-Identifier: AGPL-3.0-or-later
import { errorReport, isOwn } from "@j3-bots/client-runtime/errorReport";
import type { HeldReports } from "@j3-bots/client-runtime/telling";

// The reports this device holds for its server, in the storage every window
// of the app shares: one that breaks may never reach the server itself, and
// the app's own window tells them (./telling.ts) or, with usage data off,
// deletes them. Those of another version, the desktop app's own included, are
// deleted too: they would be told as this one's, which may be what fixed them,
// and their places are of files it does not have.

const KEY = "j3:reports";
/** Past these, what is broken is broken already: the first say how it began. */
const MOST_HELD = 5;
const MOST_A_PAGE = 20;

/** The release this page is of, which is the desktop app's too. */
const VERSION = import.meta.env.J3_VERSION;

const read = (): ReadonlyArray<unknown> => {
  try {
    const held: unknown = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (typeof held !== "object" || held === null) return [];
    if ("version" in held && held.version === VERSION && "reports" in held) {
      if (Array.isArray(held.reports)) return held.reports;
    }
    localStorage.removeItem(KEY);
    return [];
  } catch {
    return [];
  }
};

const listeners = new Set<() => void>();
let taken = 0;

/** Holds `report`, as JSON; whoever tells it decodes it. */
export const holdReport = (report: unknown): void => {
  const held = read();
  if (held.length >= MOST_HELD || taken >= MOST_A_PAGE) return;
  taken += 1;
  try {
    localStorage.setItem(KEY, JSON.stringify({ version: VERSION, reports: [...held, report] }));
  } catch {
    return;
  }
  for (const listener of listeners) listener();
};

export const held: HeldReports = {
  take: () => {
    const all = read();
    if (all.length > 0) localStorage.removeItem(KEY);
    return all;
  },
  onHeld: (listener) => {
    // Another window's hold is a change of storage; this one's is not.
    const elsewhere = (event: StorageEvent) => {
      if (event.key === KEY && event.newValue !== null) listener();
    };
    listeners.add(listener);
    window.addEventListener("storage", elsewhere);
    return () => {
      listeners.delete(listener);
      window.removeEventListener("storage", elsewhere);
    };
  },
};

const assets = `${window.location.origin}/assets/`;
const ownFile = (location: string) =>
  location.startsWith(assets) ? `web/${location.slice(assets.length)}` : undefined;

/** One error can break a screen, then the one around it, and be told by React and the page both. */
const seen = new WeakSet<object>();

/**
 * Holds a report of `error` when J3 Bots' own code is in its stack: an
 * extension of the browser's can throw on the page too, and work the page
 * gave up on is no error.
 */
export const holdError = (error: unknown): void => {
  if (typeof error !== "object" || error === null || seen.has(error)) return;
  seen.add(error);
  if (error instanceof DOMException && error.name === "AbortError") return;
  const report = errorReport(error, { process: "web", severity: "defect", ownFile });
  if (isOwn(report)) holdReport(report);
};
