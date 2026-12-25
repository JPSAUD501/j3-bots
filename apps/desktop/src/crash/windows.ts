// SPDX-License-Identifier: AGPL-3.0-or-later
import { type ClientTelemetryEvent, runTime } from "@j3-bots/contracts";
import type { I18n } from "@j3-bots/i18n";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import {
  app,
  type BrowserWindow,
  dialog,
  type RenderProcessGoneDetails,
  type WebContents,
} from "electron";
import { againIn } from "./again.ts";
import type { CrashNotes } from "./notes.ts";

// A window of the app whose page's process ended, as when the system runs out
// of memory, is left blank by Electron. It loads the page it showed again, by
// itself, and asks when that did not last. A page that stopped answering is
// the person's to wait for or to load again, as in Chrome.

type Ended = Extract<ClientTelemetryEvent, { readonly event: "process.ended" }>["properties"];
export type EndReason = Ended["reason"];

const REASONS: Partial<Record<RenderProcessGoneDetails["reason"], EndReason>> = {
  crashed: "crashed",
  "abnormal-exit": "crashed",
  oom: "oom",
  "memory-eviction": "oom",
  killed: "killed",
  "launch-failed": "launch-failed",
};

/** How a process of Chromium's ended, or null for one that ended as it should. */
export const endReason = (reason: RenderProcessGoneDetails["reason"]): EndReason | null =>
  reason === "clean-exit" ? null : (REASONS[reason] ?? "other");

/** Notes that `process` ended for `reason`, after `ranFor` ms when that is known. */
export const noteEnd = (
  notes: CrashNotes,
  process: Ended["process"],
  reason: EndReason,
  ranFor: number | null,
): void =>
  notes.add({
    event: "process.ended",
    properties: { process, reason, ranFor: ranFor === null ? null : runTime(ranFor), repeats: "0" },
  });

/** Pages whose process the person had ended: that is no crash. */
const endedOnPurpose = new WeakSet<WebContents>();

/** Ends the one process that runs `pages`, as the person asked. */
export const endPages = (pages: ReadonlyArray<WebContents>): void => {
  for (const page of pages) endedOnPurpose.add(page);
  pages[0]?.forcefullyCrashRenderer();
};

/** Notes when the process of `tab`, a page of the browser's, ends by itself. */
export const watchTab = (notes: CrashNotes, tab: WebContents): void => {
  tab.on("render-process-gone", (_event, details) => {
    const reason = endReason(details.reason);
    if (endedOnPurpose.delete(tab) || reason === null || reason === "killed") return;
    noteEnd(notes, "browser-tab", reason, null);
  });
};

interface ComingBack {
  /** How long until its page may come back by itself: 0 for now. */
  readonly wait: () => number;
  readonly now: () => void;
  /** Once the window is looked at, or after `wait` ms: no one is there to ask. */
  readonly later: (wait: number) => void;
}

/** Brings back the page of `window` with `load`, once a while by itself (`againIn`). */
export const comingBack = (window: BrowserWindow, load: () => void): ComingBack => {
  let last: number | null = null;
  let waiting: Fiber.Fiber<void> | null = null;
  const stopWaiting = () => {
    if (waiting !== null) Effect.runFork(Fiber.interrupt(waiting));
    waiting = null;
    window.off("show", now);
  };
  const now = () => {
    stopWaiting();
    if (window.isDestroyed()) return;
    last = performance.now();
    load();
  };
  window.once("closed", stopWaiting);
  // Loaded by anything else meanwhile, it is back already.
  window.webContents.on("did-start-navigation", (details) => {
    if (details.isMainFrame && !details.isSameDocument) stopWaiting();
  });
  return {
    wait: () => againIn(last, performance.now()),
    now,
    later: (wait) => {
      window.once("show", now);
      waiting = Effect.runFork(Effect.sleep(wait).pipe(Effect.andThen(Effect.sync(now))));
    },
  };
};

interface Options {
  readonly i18n: () => I18n;
  /** What the person may do instead of opening its page again: `label` names it. */
  readonly leave: { readonly label: (i18n: I18n) => string; readonly go: () => void };
  /** Whether it is still to show for the first time, and someone waits for it: it shows to ask them. */
  readonly awaited?: () => boolean;
  /** Called as its page's process ends or stops answering, `ranFor` ms after it began. */
  readonly onEnd?: (reason: EndReason, ranFor: number) => void;
}

export interface KeptPage {
  /**
   * Loads the page again if it is gone: the person is about to use it, to answer what only it
   * can ask, or stayed after they chose to leave (`Options.leave`).
   */
  readonly bringBack: () => void;
}

/** Brings `window`'s page back each time its process ends or freezes, for as long as the window lives. */
export const keepsPage = (
  window: BrowserWindow,
  { i18n, leave, awaited, onEnd }: Options,
): KeptPage => {
  const contents = window.webContents;
  let startedAt = performance.now();
  const back = comingBack(window, () => {
    startedAt = performance.now();
    contents.reload();
  });
  /** The person chose to end it: it was told as frozen, and comes back at once. */
  let wanted = false;
  let frozen: AbortController | null = null;
  let broke: AbortController | null = null;

  const ask = async () => {
    const asking = new AbortController();
    broke = asking;
    const words = i18n();
    const { response } = await dialog.showMessageBox(window, {
      type: "error",
      message: words.t("desktop.broke.window"),
      buttons: [words.t("desktop.broke.openAgain"), leave.label(words)],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
      signal: asking.signal,
    });
    broke = null;
    if (asking.signal.aborted || window.isDestroyed()) return;
    if (response === 0) back.now();
    else leave.go();
  };

  contents.on("render-process-gone", (_event, details) => {
    const reason = endReason(details.reason);
    frozen?.abort();
    if (reason === null || window.isDestroyed()) return;
    if (!wanted) onEnd?.(reason, performance.now() - startedAt);
    const wait = wanted ? 0 : back.wait();
    wanted = false;
    // Chromium is still taking the old process down as this is told.
    if (wait === 0) return void setImmediate(back.now);
    if (!window.isVisible() && awaited?.() === true) window.show();
    if (window.isVisible()) void ask();
    else back.later(wait);
  });

  // Brought back by anything else, there is nothing left to ask.
  contents.on("did-start-navigation", (details) => {
    if (details.isMainFrame && !details.isSameDocument) broke?.abort();
  });

  const askToWait = async () => {
    const asking = new AbortController();
    frozen = asking;
    const { t } = i18n();
    const { response } = await dialog.showMessageBox(window, {
      type: "warning",
      message: t("desktop.broke.frozen"),
      buttons: [t("desktop.broke.wait"), t("desktop.menu.reload")],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
      signal: asking.signal,
    });
    frozen = null;
    if (response === 0 || asking.signal.aborted || window.isDestroyed()) return;
    wanted = true;
    contents.forcefullyCrashRenderer();
  };
  window.on("unresponsive", () => {
    if (frozen !== null || !window.isVisible()) return;
    onEnd?.("hung", performance.now() - startedAt);
    void askToWait();
  });
  window.on("responsive", () => frozen?.abort());

  return {
    bringBack: () => {
      if (!window.isDestroyed() && contents.isCrashed()) back.now();
    },
  };
};

/** Notes the ends of the processes Chromium runs for all the app's windows, which it starts again itself. */
export const watchHelpers = (notes: CrashNotes): void => {
  app.on("child-process-gone", (_event, { type, reason: gone }) => {
    const reason = endReason(gone);
    if (reason === null || reason === "killed") return;
    if (type === "GPU") noteEnd(notes, "gpu", reason, null);
    else if (type === "Utility") noteEnd(notes, "utility", reason, null);
  });
};
