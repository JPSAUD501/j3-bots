// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off globalConsole:off globalDate:off globalTimers:off -- Runs outside the app's program, and after it failed: where the bundle is, and a file written at once.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeUrl from "node:url";
import { errorReport, isOwn } from "@j3-bots/client-runtime/errorReport";
import { TelemetryErrorCode } from "@j3-bots/contracts";
import { createI18n, type I18n, resolveLocale } from "@j3-bots/i18n";
import * as Schema from "effect/Schema";
import * as Duration from "effect/Duration";
import { app, dialog } from "electron";
import { userDataFolder } from "../identity.ts";
import { KILLED_WITHIN, STOP_DEADLINE } from "../localServer/stopping.ts";
import { restartApp } from "../restart.ts";
import { RESTART_FILE, type RestartState, restartStateText } from "../restartState.ts";
import { againIn } from "./again.ts";
import { crashNotes } from "./notes.ts";

// What the app does with an error nothing handled, in its main process.
// Electron's own answer is a box with the stack in it, which holds the whole
// app, its windows and what bots do through it, until someone closes it, and
// then goes on. Here an error that says only that a connection broke, or that
// a promise no one waited for failed, is noted and the app goes on: neither
// leaves half-done work behind that anything else reads. After any other,
// what the app holds in memory may be wrong, which could be written over the
// person's settings or keep a window from ever closing: it notes the error
// and starts again, its windows as they were, as it does into an update. It
// does that by itself once in a while (`againIn`), and asks when it is not
// enough, or when the next run could not know that this one did. An app that is
// already quitting, or making way for an update, is not brought back: it ends
// as it was going to. The bots' server on this computer stops with it as in any
// quit, and goes on with what it had when the app is back.

/**
 * How long the app may take to quit as it should before it ends: its server
 * stops first, or is killed, then its windows close and save. It is given
 * this long again once a move of the bots under way has ended: cut short, the
 * move's export would go on without the app that keeps that they moved.
 */
const QUIT_WITHIN = Duration.toMillis(STOP_DEADLINE) + Duration.toMillis(KILLED_WITHIN) + 10_000;

/** The system's word for a connection or a pipe that broke, when its owner did not listen for it. */
const BROKEN_CONNECTION: ReadonlySet<unknown> = new Set([
  "EAI_AGAIN",
  "ECONNABORTED",
  "ECONNREFUSED",
  "ECONNRESET",
  "EHOSTDOWN",
  "EHOSTUNREACH",
  "ENETDOWN",
  "ENETUNREACH",
  "ENOTFOUND",
  "EPIPE",
  "ETIMEDOUT",
]);

const folder = userDataFolder(app.getPath("appData"), app.isPackaged);
const bundle = `${NodeUrl.pathToFileURL(NodePath.join(app.getAppPath(), "dist")).href}/`;

/** What went wrong in the app, for its main window's page to tell or delete. */
export const notes = crashNotes(folder, app.getVersion());

const noted = (error: unknown, severity: "fatal" | "defect") =>
  errorReport(error, {
    process: "desktop-main",
    severity,
    ownFile: (location) =>
      location.startsWith(bundle) ? `desktop/${location.slice(bundle.length)}` : undefined,
    isCode: Schema.is(TelemetryErrorCode),
  });

const codeOf = (error: unknown): unknown =>
  error instanceof Error ? Reflect.get(error, "code") : undefined;

let words = (): I18n => createI18n(resolveLocale(app.getPreferredSystemLanguages()));
let windowsNow: (() => RestartState) | null = null;
let moveUnderWay = (): Promise<void> | null => null;

/**
 * The app is up: it says its words in `i18n`'s language, starts again with its
 * windows as `state` says, and does not end during a move of the bots to
 * another server: `moving` answers when the one under way ends, or null.
 */
export const appIsUp = (up: {
  readonly i18n: () => I18n;
  readonly state: () => RestartState;
  readonly moving: () => Promise<void> | null;
}): void => {
  words = up.i18n;
  windowsNow = up.state;
  moveUnderWay = up.moving;
};

/** The app is on its way out, as the person or the system asked. */
let quitting = false;
/** It makes way for an update, which starts it again itself. */
let updating = false;
/** An error it cannot go on from was met. */
let ending = false;
let lastCall: NodeJS.Timeout | null = null;
let stalled: NodeJS.Timeout | null = null;

const endAtLast = () => {
  lastCall ??= setTimeout(() => {
    const move = moveUnderWay();
    if (move === null) return app.exit(1);
    const wait = () => {
      lastCall = null;
      endAtLast();
    };
    move.then(wait, wait);
  }, QUIT_WITHIN);
};

const restart = (asked: boolean) => {
  endAtLast();
  restartApp({ asked });
};

const ask = async () => {
  await app.whenReady();
  const { t } = words();
  const { response } = await dialog.showMessageBox({
    type: "error",
    message: t("desktop.broke.app"),
    buttons: [t("desktop.broke.openAgain"), t("desktop.menu.quit")],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });
  if (response === 0) {
    notes.startsAgain(Date.now());
    restart(true);
  } else {
    endAtLast();
    app.quit();
  }
};

/** Ends the app and starts it again: by itself, or as the person says when it just did. */
const recover = (keepWindows: boolean) => {
  const now = Date.now();
  // Asked too where the next run could not tell that this one started it: it would never end.
  if (againIn(notes.startedAgainAt(), now) > 0 || !notes.startsAgain(now)) {
    // Started plainly if they say so: what it had open may be what fails.
    ask().catch(() => app.exit(1));
    return;
  }
  try {
    if (keepWindows && windowsNow !== null) {
      NodeFS.writeFileSync(NodePath.join(folder, RESTART_FILE), restartStateText(windowsNow()));
    }
  } catch (cause) {
    console.error("Keeping what the restart brings back failed", cause);
  }
  restart(false);
};

/** Ends the app after `error`, which it cannot go on from. */
export const failed = (error: unknown): void => {
  console.error("J3 Bots met an error it cannot go on from", error);
  if (ending) return;
  ending = true;
  // Its page may not live to tell what it is handed now.
  notes.tell(null);
  notes.add(noted(error, "fatal"));
  if (quitting) endAtLast();
  else if (updating) endStalledInstall();
  else recover(true);
};

/**
 * An install quits the app as it starts (updater.ts): one that has not in this
 * long never began, and nobody would bring the app back. It comes back as the
 * install kept it to: its windows are hidden by now.
 */
const endStalledInstall = () => {
  stalled = setTimeout(() => {
    if (!quitting) recover(false);
  }, QUIT_WITHIN);
};

/** An install begins, and the app goes once it is ready. */
export const updateBegins = (): void => {
  updating = true;
};

/** The install failed and the app stays: an error met meanwhile is dealt with now. */
export const updateFailed = (): void => {
  updating = false;
  if (!ending || quitting) return;
  if (stalled !== null) clearTimeout(stalled);
  recover(true);
};

/** Watches the main process, from before any of the app's own code runs. */
export const guard = (): void => {
  // From the first ask on: nothing in the app takes a quit back (localServer/quitGate.ts).
  app.on("before-quit", () => {
    quitting = true;
    if (ending) endAtLast();
  });
  process.on("uncaughtException", (error) => {
    const code = codeOf(error);
    if (!BROKEN_CONNECTION.has(code)) return failed(error);
    notes.add(noted(error, "defect"));
    // Printing to an output that closed is this same error again.
    if (code !== "EPIPE") console.error("A connection broke with no one listening", error);
  });
  process.on("unhandledRejection", (error) => {
    const report = noted(error, "defect");
    // Electron refuses a load that another one cut short: nothing of the app's failed.
    if (isOwn(report)) notes.add(report);
    console.error("A promise failed with no one waiting for it", error);
  });
};
