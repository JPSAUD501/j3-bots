// SPDX-License-Identifier: AGPL-3.0-or-later
import { type ClientReport, errorReport, isOwn } from "@j3-bots/client-runtime/errorReport";
import type { HeldReports } from "@j3-bots/client-runtime/telling";
import { requireOptionalNativeModule } from "expo";

// What went wrong on this phone, held by the app's own module
// (`modules/crash-notes`), which writes it at once and adds what ended the
// app outside its JavaScript, until the server says whether it takes it.

const native = requireOptionalNativeModule<{
  add(report: string): void;
  take(): ReadonlyArray<string>;
  sinceStart(): number | null;
}>("CrashNotes");

const listeners = new Set<() => void>();

const hold = (report: ClientReport): void => {
  native?.add(JSON.stringify(report));
  for (const listener of listeners) listener();
};

const parsed = (line: string): unknown => {
  try {
    return JSON.parse(line);
  } catch {
    // Cut short as the phone turned off.
    return null;
  }
};

export const held: HeldReports = {
  take: () => native?.take().map(parsed) ?? [],
  onHeld: (listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

/** How long the person has waited for the app, in ms; null where the app cannot tell. */
export const sinceStart = (): number | null => native?.sinceStart() ?? null;

/** The one file the app's JavaScript is in, which Hermes names in a release's stacks. */
const BUNDLE = "index.android.bundle";
/** Of one run, however many things break in it. */
const MOST_A_RUN = 20;
let noted = 0;
const seen = new WeakSet<object>();

/** Holds a report of `error`: `fatal` when the app ends of it. */
export const noteError = (error: unknown, severity: "fatal" | "defect"): void => {
  if (typeof error !== "object" || error === null || seen.has(error) || noted >= MOST_A_RUN) return;
  seen.add(error);
  const report = errorReport(error, {
    process: "android-js",
    severity,
    ownFile: (location) =>
      location === BUNDLE || location.endsWith(`/${BUNDLE}`) ? `android/${BUNDLE}` : undefined,
  });
  if (!isOwn(report)) return;
  noted += 1;
  hold(report);
};
