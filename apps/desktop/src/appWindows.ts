// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  AppWindowTarget,
  appWindowKey,
  appWindowPath,
  CONTROLS_ROW,
  IPC_CHANNELS,
} from "@j3-bots/desktop-bridge";
import type { I18n } from "@j3-bots/i18n";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  app,
  type BrowserWindow,
  ipcMain,
  type IpcMainEvent,
  type NativeImage,
  screen,
} from "electron";
import { followFill, type WindowFill } from "./appearance.ts";
import { keptPlaces, oneEach, placeOf } from "./appWindowPlace.ts";
import { keepsPage } from "./crash/windows.ts";
import { DesktopSettings, type WindowState } from "./settings.ts";
import { APP_WINDOW_SIZE, openingBounds } from "./window.ts";
import { windowWithControls } from "./windowControls.ts";

// An app in a window of its own, beside the main one (docs/architecture/clients.md,
// "Desktop"): the web client's page at `appWindowPath`, which keeps its own
// connection, as the browser's window does. One window per app, which a
// second ask brings forward; it opens where that app's window last closed.

const decodeTarget = Schema.decodeUnknownOption(AppWindowTarget);

interface Options {
  readonly appOrigin: string;
  readonly preload: string;
  /** Whether an IPC message comes from the top frame of one of the app's own pages. */
  readonly fromApp: (event: IpcMainEvent) => boolean;
  /** What a window fills with before its page paints, and as the person's look changes. */
  readonly fill: WindowFill;
  /** The icon Linux shows a window with; the other systems take the app's own. */
  readonly icon: NativeImage | null;
  /** The app's words, in the language now. */
  readonly i18n: () => I18n;
}

/** Puts `window` in front of the person, restored if it was minimized. */
const bringForward = (window: BrowserWindow) => {
  if (window.isDestroyed()) return;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
};

/**
 * Opens an app's window as a page asks (`openAppWindow`), or brings forward
 * the one it has. `closeAll` closes every one at once, as the pages' storage
 * is about to be cleared.
 */
export const serve = Effect.fn("desktop.appWindows.serve")(function* (options: Options) {
  const settings = yield* DesktopSettings;
  const runFork = Effect.runForkWith(yield* Effect.context<never>());
  const windows = oneEach<BrowserWindow>();
  /** What each app's window shows, by its key, for a restart to open those open again. */
  const targets = new Map<string, AppWindowTarget>();
  /** Where each app's window last closed, as the settings keep it. */
  let places = (yield* settings.get).appWindows;
  let quitting = false;

  /** Keeps where `window`, of the app `key` names, is now, for the next time it opens. */
  const keepPlace = (key: string, window: BrowserWindow) => {
    const place: WindowState = { ...window.getNormalBounds(), maximized: window.isMaximized() };
    places = keptPlaces(places, key, place);
    return settings
      .update((now) => ({ ...now, appWindows: keptPlaces(now.appWindows, key, place) }))
      .pipe(
        Effect.asVoid,
        Effect.catch((error) => Effect.logWarning("Saving an app window's place failed", error)),
      );
  };

  const make = (target: AppWindowTarget, key: string): BrowserWindow => {
    targets.set(key, target);
    const placed = openingBounds(
      placeOf(places, key),
      screen.getAllDisplays().map((display) => display.workArea),
      APP_WINDOW_SIZE,
    );
    // The app's header is its top row, which the window's controls share.
    const window = windowWithControls(CONTROLS_ROW.appWindow, {
      ...placed.bounds,
      minWidth: APP_WINDOW_SIZE.min.width,
      minHeight: APP_WINDOW_SIZE.min.height,
      show: false,
      // Until the page names it after its app.
      title: "J3 Bots",
      backgroundColor: options.fill.windowBackground(),
      ...(options.icon === null ? {} : { icon: options.icon }),
      autoHideMenuBar: true,
      webPreferences: {
        preload: options.preload,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webviewTag: false,
      },
    });
    followFill(window, options.fill);
    let shown = false;
    keepsPage(window, {
      i18n: options.i18n,
      leave: { label: ({ t }) => t("desktop.broke.close"), go: () => window.close() },
      awaited: () => !shown,
    });
    window.once("ready-to-show", () => {
      shown = true;
      if (placed.maximized) window.maximize();
      window.show();
    });
    // Where it was is saved before it goes, so a quit does not end the app first.
    let placeSaved = false;
    window.on("close", (event) => {
      if (placeSaved) return;
      event.preventDefault();
      runFork(
        keepPlace(key, window).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              placeSaved = true;
              // Holding the close back stopped a quit under way: it goes on.
              if (quitting) app.quit();
              else if (!window.isDestroyed()) window.close();
            }),
          ),
        ),
      );
    });
    window.on("closed", () => windows.closed(key, window));
    window
      .loadURL(`${options.appOrigin}${appWindowPath(target)}`)
      .catch((error: unknown) => runFork(Effect.logError("Loading an app's window failed", error)));
    return window;
  };

  const open = (target: AppWindowTarget) => {
    const key = appWindowKey(target);
    const { window, made } = windows.open(key, () => make(target, key));
    // A window on its way shows by itself, once its page is ready.
    if (!made) bringForward(window);
  };

  yield* Effect.acquireRelease(
    Effect.sync(() => {
      const beforeQuit = () => {
        quitting = true;
      };
      app.on("before-quit", beforeQuit);
      ipcMain.on(IPC_CHANNELS.openAppWindow, (event, request: unknown) => {
        const decoded = decodeTarget(request);
        if (!options.fromApp(event) || Option.isNone(decoded)) return;
        open(decoded.value);
      });
      return beforeQuit;
    }),
    (beforeQuit) =>
      Effect.sync(() => {
        app.off("before-quit", beforeQuit);
        ipcMain.removeAllListeners(IPC_CHANNELS.openAppWindow);
      }),
  );

  return {
    /** Opens `target`'s window, or brings forward the one it has, as a page asks. */
    open,
    /** What the windows open now show, for a restart to open them again. */
    openTargets: (): ReadonlyArray<AppWindowTarget> =>
      windows
        .all()
        .filter(({ window }) => !window.isDestroyed())
        .flatMap(({ key }) => {
          const target = targets.get(key);
          return target === undefined ? [] : [target];
        }),
    /**
     * Closes every app's window now, its place kept: their pages share the
     * main window's storage, and one left open would write to what is cleared.
     */
    closeAll: Effect.suspend(() =>
      Effect.forEach(
        windows.all(),
        ({ key, window }) =>
          Effect.suspend(() => {
            if (window.isDestroyed()) return Effect.void;
            const kept = keepPlace(key, window);
            window.destroy();
            return kept;
          }),
        { discard: true },
      ),
    ),
  };
});
