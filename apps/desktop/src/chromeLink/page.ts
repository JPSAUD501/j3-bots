// SPDX-License-Identifier: AGPL-3.0-or-later
import { IPC_CHANNELS } from "@j3-bots/desktop-bridge";
import { ChromeLinkRequest, ChromeLinkState } from "@j3-bots/desktop-bridge/chromeLink";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { type BrowserWindow, ipcMain, type IpcMainInvokeEvent } from "electron";
import type { ChromeLink } from "./service.ts";

// J3 Link for Chrome in the app's page (Settings → Browser): the page asks
// with a `ChromeLinkRequest`, and hears the state each time it changes.

const decodeRequest = Schema.decodeUnknownOption(ChromeLinkRequest);
const encodeState = Schema.encodeSync(ChromeLinkState);

/** Answers the main window's page about `chromeLink` for as long as the scope lives. */
export const serveChromeLinkPage = Effect.fn("ChromeLink.servePage")(function* (options: {
  readonly chromeLink: ChromeLink;
  readonly main: BrowserWindow;
  readonly fromApp: (event: IpcMainInvokeEvent) => boolean;
}) {
  const runPromise = Effect.runPromiseWith(yield* Effect.context<never>());
  yield* SubscriptionRef.changes(options.chromeLink.state).pipe(
    Stream.runForEach((state) =>
      Effect.sync(() => {
        if (!options.main.isDestroyed())
          options.main.webContents.send(IPC_CHANNELS.chromeLinkChanged, encodeState(state));
      }),
    ),
    Effect.forkScoped,
  );
  yield* Effect.acquireRelease(
    Effect.sync(() =>
      ipcMain.handle(IPC_CHANNELS.chromeLink, (event, raw: unknown) => {
        const request = decodeRequest(raw);
        if (!options.fromApp(event) || Option.isNone(request)) return null;
        return runPromise(Effect.map(options.chromeLink.ask(request.value), encodeState));
      }),
    ),
    () => Effect.sync(() => ipcMain.removeHandler(IPC_CHANNELS.chromeLink)),
  );
});
