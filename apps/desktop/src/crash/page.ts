// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ClientReport } from "@j3-bots/client-runtime/errorReport";
import { IPC_CHANNELS } from "@j3-bots/desktop-bridge";
import * as Effect from "effect/Effect";
import { type BrowserWindow, ipcMain, type IpcMainEvent } from "electron";
import type { CrashNotes } from "./notes.ts";

/**
 * Hands `notes` to the page of `window`, the main one, from when it asks until
 * it loads again or its process ends. A page that froze is told nothing
 * meanwhile (main.ts), and what was kept once it answers again: it asks only
 * as it loads.
 */
export const serveNotes = Effect.fn("desktop.serveNotes")(function* (options: {
  readonly notes: CrashNotes;
  readonly window: BrowserWindow;
  readonly fromApp: (event: IpcMainEvent) => boolean;
}) {
  const { notes, window, fromApp } = options;
  const contents = window.webContents;
  let asked: ((report: ClientReport) => void) | null = null;
  const gone = () => {
    asked = null;
    notes.tell(null);
  };
  contents.on("did-start-navigation", (details) => {
    if (details.isMainFrame && !details.isSameDocument) gone();
  });
  contents.on("render-process-gone", gone);
  window.on("responsive", () => {
    if (asked !== null) notes.tell(asked);
  });
  yield* Effect.acquireRelease(
    Effect.sync(() =>
      ipcMain.on(IPC_CHANNELS.reportsWanted, (event) => {
        if (event.sender !== contents || !fromApp(event)) return;
        asked = (report) => {
          if (!contents.isDestroyed()) contents.send(IPC_CHANNELS.report, report);
        };
        notes.tell(asked);
      }),
    ),
    () => Effect.sync(() => ipcMain.removeAllListeners(IPC_CHANNELS.reportsWanted)),
  );
});
