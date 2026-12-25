// SPDX-License-Identifier: AGPL-3.0-or-later
import type { DeviceId } from "@j3-bots/contracts";
import {
  type BrowserAsk,
  type Destination,
  IPC_CHANNELS,
  LookingAtChange,
  LookingAtSettings,
  QUICK_ACCESS_PATH,
  QuickAccessCue,
  QuickAccessHide,
  QuickAccessOpen,
  QuickAccessPicture,
  QuickAccessPictureRequest,
  QuickAccessReport,
  type ShellCommand,
} from "@j3-bots/desktop-bridge";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  app,
  BrowserWindow,
  ipcMain,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  screen,
} from "electron";
import {
  cornerOffset,
  defaultOffset,
  placeOn,
  quickAccessBounds,
  quickAccessSize,
  shortcutStep,
  withPlace,
} from "./quickAccessPlace.ts";
import type { Appearance } from "./appearance.ts";
import { commandSender } from "./commands.ts";
import type { FrontWindow, WindowReader } from "./lookingAt/index.ts";
import { contains } from "./screen/geometry.ts";
import { comingBack, endReason, type EndReason } from "./crash/windows.ts";
import { DesktopSettings } from "./settings.ts";

// Quick access: a small window on the conversation of one of the person's bots,
// which the global shortcut opens and closes. It has no frame and, where the desktop
// composites its windows, is see-through around a rounded card; it stands
// above the other windows while it shows, is not listed in the taskbar, and
// is dragged by the card's header, which the page marks as the window's
// handle. The window is made once and kept hidden, its page loaded and
// following the server, so the shortcut only has to show it.
//
// Its page is the web client's own, at `/quick`, under the preload script and
// the navigation rules of the main window. Four things only that page may
// ask: say whether it has a bot to show, hide the window, open the main
// window at a conversation, and take a picture of the window that was in
// front.
//
// It also opens over a page of the app's browser, on the bot the person asks
// about it. What they left for that is the page, so going back to one of the
// app's windows puts it away, which it does for no other showing.
//
// The global shortcut, pressed over another app, reads that app's window
// (`WindowReader`) as quick access opens: its app's name and, unless the
// operator turned it off, its title, which the page shows as it opens. A
// picture of it is taken only when the page asks, which it does only when
// the operator wants one. Nothing is read from the tray's menu, over one of
// the app's own windows, or where the system gives an app no other's window;
// what was read goes with the showing it was read for.

const decodeReport = Schema.decodeUnknownOption(QuickAccessReport);
const decodeOpen = Schema.decodeUnknownOption(QuickAccessOpen);
const decodeHide = Schema.decodeUnknownOption(QuickAccessHide);
const decodePictureRequest = Schema.decodeUnknownOption(QuickAccessPictureRequest);
const decodeLookingAtChange = Schema.decodeUnknownOption(LookingAtChange);
const encodeCue = Schema.encodeSync(QuickAccessCue);
const encodePicture = Schema.encodeSync(QuickAccessPicture);
const encodeLookingAt = Schema.encodeSync(LookingAtSettings);

/** How long the page has to go out before the window is hidden under it. */
const LEAVE_WITHIN = Duration.millis(600);
/** How long after the window last moved its place is kept: a drag reports many moves. */
const SETTLED_AFTER = Duration.millis(250);

interface Options {
  /** The app's window, which quick access lives beside and goes with. */
  readonly main: BrowserWindow;
  /** The origin of the app's pages. */
  readonly appOrigin: string;
  /** The preload script, the main window's own. */
  readonly preload: string;
  /** Whether an IPC message comes from the top frame of one of the app's own pages. */
  readonly fromApp: (event: IpcMainEvent | IpcMainInvokeEvent) => boolean;
  /** Whether a transparent window shows what is behind it here (`transparencyHere`). */
  readonly transparent: boolean;
  /** On Wayland the compositor places windows: the app neither sets nor reads where one stands. */
  readonly wayland: boolean;
  /** Shows the main window with the cursor in its composer: what the shortcut does while quick access has nothing to show. */
  readonly showMain: () => void;
  /** Shows the main window at `target`, under the pairing that listed it. */
  readonly openInMain: (target: Destination, pairing: DeviceId) => void;
  /** How the window in front is read here. */
  readonly reader: WindowReader;
  /** The colors the app's windows fill with, its card's among them. */
  readonly appearance: Appearance;
  /** Called as its page's process ends by itself, `ranFor` ms after it began. */
  readonly onEnd: (reason: EndReason, ranFor: number) => void;
}

/** What opens quick access: the global shortcut, or the tray's menu. */
export type Opener = "shortcut" | "menu";

export interface QuickAccess {
  /** What the global shortcut does: opens quick access, or closes it while the cursor is in it. */
  readonly toggle: (from: Opener) => void;
  /**
   * Opens on the bot of `asked`, with the page the person asks about in its
   * composer, over `over`, the window that shows the page. Answers whether it
   * did: with no bot to show, it is for the main window.
   */
  readonly ask: (asked: BrowserAsk, over: BrowserWindow | null) => boolean;
  /** Whether `window` is its own. */
  readonly owns: (window: BrowserWindow) => boolean;
  /**
   * Has it go out as it does when the operator closes it: done once it is off
   * the screen, or at once when it is not on it. Unlike then, the keys go to
   * no other app: what puts it away has a use for them.
   */
  readonly putAway: Effect.Effect<void>;
  /** Hands its page `command` while the cursor is in it, and answers whether it did. */
  readonly take: (command: ShellCommand) => boolean;
  /**
   * Takes its page off the window, with everything that page held open, as
   * the storage it shares with the main window's: done once that is so. The
   * page comes back the next time the main window's loads.
   */
  readonly unload: Effect.Effect<void>;
}

/** The way out of the window's page, once it was told to leave. */
interface Leaving {
  /** Hides the window once the page has had its time. */
  readonly timer: Fiber.Fiber<void>;
  /** Done when the window is hidden, or came back to hand. */
  readonly over: Deferred.Deferred<void>;
  /** Whether the app the operator was in gets the keys back. */
  readonly givesKeysBack: boolean;
}

/** The page the person asked about in a showing. */
interface OverPage {
  /** The window that shows the page, which gets the keys back; none once they left it for another app. */
  readonly window: BrowserWindow | null;
  /** The ask opened the showing: going back to one of the app's windows puts it away. */
  readonly opened: boolean;
  /**
   * Quick access has had the keys in it: another window of the app that takes
   * them from then on is one the person went to.
   */
  hadKeys: boolean;
}

/** Keeps the quick access window, hidden until asked for, while the scope lasts. */
export const serve = Effect.fn("desktop.quickAccess")(function* ({
  main,
  appOrigin,
  preload,
  fromApp,
  transparent,
  wayland,
  showMain,
  openInMain,
  reader,
  appearance,
  onEnd,
}: Options) {
  const settings = yield* DesktopSettings;
  const context = yield* Effect.context<never>();
  const runSync = Effect.runSyncWith(context);
  const runPromise = Effect.runPromiseWith(context);
  const runFork = Effect.runForkWith(context);
  /** Runs `then` once `wait` has passed, unless the fiber this answers is interrupted first. */
  const after = (wait: Duration.Duration, then: () => void) =>
    runFork(Effect.sleep(wait).pipe(Effect.andThen(Effect.sync(then))));
  const cancel = (waiting: Fiber.Fiber<void> | null) => {
    if (waiting !== null) runFork(Fiber.interrupt(waiting));
  };
  const solid = !transparent;
  const size = quickAccessSize(solid);
  const url = `${appOrigin}${QUICK_ACCESS_PATH}${solid ? "?solid=true" : ""}`;

  const { toggle, ask, owns, putAway, take, unload } = yield* Effect.acquireRelease(
    Effect.sync(() => {
      const window = new BrowserWindow({
        ...size,
        show: false,
        frame: false,
        transparent,
        // What shows before the page paints, and through it where it is see-through.
        backgroundColor: solid ? appearance.cardBackground() : "#00000000",
        hasShadow: false,
        resizable: false,
        maximizable: false,
        minimizable: false,
        fullscreenable: false,
        skipTaskbar: true,
        alwaysOnTop: true,
        title: "J3 Bots",
        webPreferences: {
          preload,
          contextIsolation: true,
          sandbox: true,
          nodeIntegration: false,
          webviewTag: false,
        },
      });

      /** Whether the page has a bot to show. */
      let available = false;
      /** The page was told to leave, and the window hides once it has, or once this runs out. */
      let leaving: Leaving | null = null;
      /** The app moves the window itself: what moves it then is not the operator. */
      let placing = false;
      let settling: Fiber.Fiber<void> | null = null;
      let gone = false;

      const fromQuickAccess = (event: IpcMainEvent | IpcMainInvokeEvent) =>
        !window.isDestroyed() &&
        event.sender === window.webContents &&
        fromApp(event) &&
        URL.parse(event.senderFrame?.url ?? "")?.pathname === QUICK_ACCESS_PATH;

      /**
       * Counts each time the window is shown or brought back to hand. The
       * page names the one it went out of as it asks to be hidden: an ask
       * from before the latest, as one a page that was out of sight sends
       * late, must not put away the window the operator just asked for.
       */
      let opening = 0;
      const cue = (what: QuickAccessCue) => {
        if (!window.isDestroyed())
          window.webContents.send(IPC_CHANNELS.quickAccessCue, encodeCue(what));
      };
      const opened = (ask?: BrowserAsk) => {
        opening += 1;
        cue({ _tag: "open", opening, ...(ask === undefined ? {} : { ask }) });
        return opening;
      };
      /** What the person asked about last, while quick access shows since. */
      let overPage: OverPage | null = null;
      /** The window read as the latest showing opened, while it shows: what its picture is of. */
      let seen: { readonly opening: number; readonly front: FrontWindow } | null = null;
      /** A showing waits for the window in front to be read before it takes the keys. */
      let reading = false;
      /** Its page is on its way out no more: it has gone, or it comes back. */
      const leavingOver = () => {
        if (leaving === null) return;
        cancel(leaving.timer);
        Deferred.doneUnsafe(leaving.over, Effect.void);
        leaving = null;
      };
      /** Has the page go out, unless it is on its way: the window hides after it. */
      const leave = (givesKeysBack: boolean): Leaving => {
        if (leaving !== null) return leaving;
        // No picture is taken for a showing that is over.
        seen = null;
        cue({ _tag: "leave" });
        leaving = {
          timer: after(LEAVE_WITHIN, hide),
          over: Deferred.makeUnsafe<void>(),
          givesKeysBack,
        };
        return leaving;
      };
      const hide = () => {
        if (window.isDestroyed() || !window.isVisible()) return leavingOver();
        const givesKeysBack = window.isFocused() && leaving?.givesKeysBack !== false;
        const over = overPage?.window ?? null;
        const page = over === null || over.isDestroyed() || !over.isVisible() ? null : over;
        overPage = null;
        seen = null;
        window.hide();
        leavingOver();
        // However it was put away, its page goes out with it, and comes in afresh next time.
        cue({ _tag: "leave" });
        if (page !== null) {
          if (givesKeysBack) page.focus();
          return;
        }
        // macOS leaves the app in front with no window: hiding the app gives
        // the keys back to the one the operator was in (**Assumed**).
        if (
          process.platform === "darwin" &&
          givesKeysBack &&
          !main.isDestroyed() &&
          !main.isVisible()
        ) {
          app.hide();
        }
      };

      /** Puts the window on `workArea`, where it was left on that display or in its corner. */
      const place = (display: Electron.Display) => {
        const kept = placeOn(runSync(settings.get).quickAccess, String(display.id));
        placing = true;
        window.setBounds(quickAccessBounds(display.workArea, size, kept ?? defaultOffset(solid)));
        placing = false;
      };
      const open = (ask?: BrowserAsk) => {
        place(screen.getDisplayNearestPoint(screen.getCursorScreenPoint()));
        window.show();
        window.focus();
        return opened(ask);
      };
      /** Has the page stay, or come back in, with the keys. */
      const comeBack = (ask?: BrowserAsk) => {
        leavingOver();
        window.focus();
        return opened(ask);
      };

      /** Tells the page showing `shown` what was read of the window in front, if it still shows. */
      const tell = (shown: number, front: FrontWindow | null, pictureByDefault: boolean) => {
        if (front === null || shown !== opening || leaving !== null) return;
        if (window.isDestroyed() || !window.isVisible()) return;
        seen = { opening: shown, front };
        cue({
          _tag: "seen",
          opening: shown,
          window: { lookingAt: front.lookingAt, picture: front.picture, pictureByDefault },
        });
      };
      /**
       * Shows quick access with `show`, which answers the showing's number.
       * From the global shortcut over another app, it reads that app's
       * window too: first, where the reader must ask before quick access
       * takes the keys, for at most as long as it says.
       */
      const showOver = (from: Opener, show: () => number) => {
        if (
          from !== "shortcut" ||
          reader.reach === "none" ||
          BrowserWindow.getFocusedWindow() !== null
        ) {
          show();
          return;
        }
        const { windowTitle, windowPicture } = runSync(settings.get);
        const read = runFork(
          reader
            .front({ withTitle: windowTitle })
            .pipe(
              Effect.catchCause((cause) =>
                Effect.logWarning("Reading the window in front failed", cause).pipe(
                  Effect.as(null),
                ),
              ),
            ),
        );
        const told = (shown: number) =>
          Fiber.join(read).pipe(Effect.map((front) => tell(shown, front, windowPicture)));
        if (Duration.isZero(reader.beforeFocus)) {
          runFork(told(show()));
          return;
        }
        reading = true;
        runFork(
          Fiber.await(read).pipe(
            Effect.timeoutOption(reader.beforeFocus),
            Effect.andThen(
              Effect.sync(() => {
                reading = false;
                return window.isDestroyed() ? null : show();
              }),
            ),
            Effect.flatMap((shown) => (shown === null ? Effect.void : told(shown))),
          ),
        );
      };

      // Where the operator drags it is kept for the display it was dragged on,
      // once the drag has settled, and a window left partly off that display
      // comes back onto it.
      const settled = () => {
        settling = null;
        if (window.isDestroyed() || !window.isVisible()) return;
        const bounds = window.getBounds();
        const display = screen.getDisplayMatching(bounds);
        const fitted = quickAccessBounds(
          display.workArea,
          size,
          cornerOffset(display.workArea, bounds),
        );
        if (fitted.x !== bounds.x || fitted.y !== bounds.y) {
          placing = true;
          window.setBounds(fitted);
          placing = false;
        }
        const offset = cornerOffset(display.workArea, fitted);
        const key = String(display.id);
        const kept = placeOn(runSync(settings.get).quickAccess, key);
        if (kept !== null && kept.right === offset.right && kept.bottom === offset.bottom) return;
        void runPromise(
          settings
            .update((current) => ({
              ...current,
              quickAccess: withPlace(current.quickAccess, key, offset),
            }))
            .pipe(
              Effect.catch((error) =>
                Effect.logWarning("Saving where quick access stands failed", error),
              ),
            ),
        );
      };
      const moved = () => {
        if (placing || wayland || !window.isVisible()) return;
        // Moved with the pointer elsewhere, it is the window manager placing it, as
        // some do right after it shows, not the operator dragging it.
        if (!contains(window.getBounds(), screen.getCursorScreenPoint())) return;
        cancel(settling);
        settling = after(SETTLED_AFTER, settled);
      };
      // Linux reports a drag as it goes (`move`); Windows and macOS also say when it ended.
      window.on("move", moved);
      window.on("moved", moved);
      // A display that changed under it: it goes back onto the one it is on.
      const displaysChanged = () => {
        if (window.isDestroyed() || !window.isVisible() || wayland) return;
        place(screen.getDisplayMatching(window.getBounds()));
      };
      screen.on("display-metrics-changed", displaysChanged);
      screen.on("display-removed", displaysChanged);

      // The system's own close (a key, a task switcher) puts it away as its button does.
      window.on("close", (event) => {
        if (gone) return;
        event.preventDefault();
        hide();
      });

      // Its page is loaded once the app's page is, and again whenever that one
      // is replaced, as after the server it runs on changed: what the page
      // held then was the other server's. That page coming back after its
      // process ended is on the same server: this one stays, as the person may
      // be in it.
      let loadedAt = performance.now();
      const load = () => {
        if (window.isDestroyed()) return;
        available = false;
        hide();
        loadedAt = performance.now();
        window.loadURL(url).catch((error: unknown) => {
          // Until it loads, the shortcut shows the main window.
          void runPromise(Effect.logWarning("Loading quick access failed", error));
        });
      };
      let mainEnded = false;
      const mainGone = () => {
        mainEnded = true;
      };
      const mainLoaded = () => {
        const cameBack = mainEnded;
        mainEnded = false;
        if (!cameBack || !available) load();
      };
      main.webContents.on("render-process-gone", mainGone);
      main.webContents.on("did-finish-load", mainLoaded);
      // A page that went away, as when its process crashed or it was loaded
      // again from the menu, has nothing to show: a window left up over it
      // would be an unseen thing that takes the clicks meant for what is behind.
      const pageGone = () => {
        available = false;
        hide();
      };
      const back = comingBack(window, load);
      window.webContents.on("render-process-gone", (_event, details) => {
        pageGone();
        const reason = endReason(details.reason);
        if (gone || reason === null) return;
        onEnd(reason, performance.now() - loadedAt);
        // Until its page is back, the shortcut shows the main window.
        const wait = back.wait();
        if (wait === 0) setImmediate(back.now);
        else back.later(wait);
      });
      window.webContents.on("did-start-navigation", (details) => {
        if (details.isMainFrame && !details.isSameDocument) pageGone();
      });

      const stopRepainting = appearance.onColors(() => {
        if (solid && !window.isDestroyed()) window.setBackgroundColor(appearance.cardBackground());
      });

      // It goes with the app's window: once that one has closed, nothing keeps the app open.
      const mainClosed = () => {
        gone = true;
        if (!window.isDestroyed()) window.destroy();
      };
      main.on("closed", mainClosed);

      ipcMain.on(IPC_CHANNELS.quickAccess, (event, report: unknown) => {
        const decoded = decodeReport(report);
        if (!fromQuickAccess(event) || Option.isNone(decoded)) return;
        available = decoded.value.available;
      });
      ipcMain.on(IPC_CHANNELS.quickAccessHide, (event, request: unknown) => {
        const decoded = decodeHide(request);
        if (!fromQuickAccess(event) || Option.isNone(decoded)) return;
        if (decoded.value.opening === opening) hide();
      });
      ipcMain.on(IPC_CHANNELS.quickAccessOpenMain, (event, request: unknown) => {
        const decoded = decodeOpen(request);
        if (!fromQuickAccess(event) || Option.isNone(decoded)) return;
        hide();
        openInMain(decoded.value.target, decoded.value.pairing);
      });
      ipcMain.handle(IPC_CHANNELS.quickAccessPicture, (event, request: unknown) => {
        const decoded = decodePictureRequest(request);
        const failed = encodePicture({ _tag: "failed" });
        if (!fromQuickAccess(event) || Option.isNone(decoded)) return failed;
        // Only of the window read for the showing that asks, while it shows.
        if (seen === null || seen.opening !== decoded.value.opening) return failed;
        if (seen.front.picture === "none") return failed;
        return runPromise(seen.front.takePicture.pipe(Effect.map(encodePicture)));
      });

      // What quick access reads, which the settings of either page show and change.
      const lookingAtNow = Effect.gen(function* () {
        const current = yield* settings.get;
        return encodeLookingAt({
          reach: reader.reach,
          title: current.windowTitle,
          pictureByDefault: current.windowPicture,
          screen: yield* reader.screen,
        });
      });
      ipcMain.handle(IPC_CHANNELS.lookingAt, (event) =>
        fromApp(event) ? runPromise(lookingAtNow) : null,
      );
      ipcMain.handle(IPC_CHANNELS.setLookingAt, (event, request: unknown) => {
        const decoded = decodeLookingAtChange(request);
        if (!fromApp(event) || Option.isNone(decoded)) return null;
        const { title, pictureByDefault } = decoded.value;
        return runPromise(
          settings
            .update((current) => ({
              ...current,
              windowTitle: title ?? current.windowTitle,
              windowPicture: pictureByDefault ?? current.windowPicture,
            }))
            .pipe(
              Effect.catch((error) =>
                Effect.logWarning("Saving what quick access reads failed", error),
              ),
              Effect.andThen(lookingAtNow),
            ),
        );
      });
      // The system's own ask comes once; Electron cannot tell it from a no.
      const askScreenAccess = Effect.gen(function* () {
        const { screenAsked } = yield* settings.get;
        yield* reader.askScreenAccess({ first: !screenAsked });
        if (screenAsked) return;
        yield* settings
          .update((current) => ({ ...current, screenAsked: true }))
          .pipe(Effect.catch((error) => Effect.logWarning("Saving the screen ask failed", error)));
      });
      ipcMain.handle(IPC_CHANNELS.askScreenAccess, (event) =>
        fromApp(event) ? runPromise(askScreenAccess.pipe(Effect.andThen(lookingAtNow))) : null,
      );

      const toggle = (from: Opener) => {
        if (window.isDestroyed()) return showMain();
        // The window in front is still being read for the showing it opens.
        if (reading) return;
        const step = shortcutStep({
          available,
          visible: window.isVisible(),
          focused: window.isFocused(),
          leaving: leaving !== null,
        });
        switch (step) {
          case "show-main":
            return showMain();
          case "open":
            return showOver(from, () => open());
          case "return":
            // Pressed over another app, that is where the person returns to.
            if (overPage !== null && BrowserWindow.getFocusedWindow() === null) {
              overPage = { ...overPage, window: null };
            }
            return showOver(from, () => comeBack());
          case "leave":
            leave(true);
        }
      };

      const ask = (asked: BrowserAsk, over: BrowserWindow | null) => {
        if (window.isDestroyed() || !available) return false;
        const shows = window.isVisible();
        overPage = {
          window: over,
          // One that is already there, and staying, was put there for more than this page.
          opened: !shows || leaving !== null || overPage?.opened === true,
          hadKeys: window.isFocused(),
        };
        if (shows) comeBack(asked);
        else open(asked);
        return true;
      };
      window.on("focus", () => {
        if (overPage !== null) overPage.hadKeys = true;
      });
      const windowFocused = (_event: Electron.Event, focused: BrowserWindow) => {
        if (focused !== window && overPage?.opened === true && overPage.hadKeys) leave(false);
      };
      app.on("browser-window-focus", windowFocused);

      const putAway = Effect.suspend(() =>
        window.isDestroyed() || !window.isVisible()
          ? Effect.void
          : Deferred.await(leave(false).over),
      );

      const send = commandSender(window);
      const take = (command: ShellCommand) => {
        if (window.isDestroyed() || !window.isFocused()) return false;
        send(command);
        return true;
      };

      const unload = Effect.promise(() => {
        if (window.isDestroyed()) return Promise.resolve();
        available = false;
        hide();
        // A blank page in its place: the one that was there is gone when this resolves.
        return window.loadURL("about:blank").catch(() => undefined);
      });

      return {
        toggle,
        ask,
        owns: (one: BrowserWindow) => one === window,
        putAway,
        take,
        unload,
        release: () => {
          gone = true;
          leavingOver();
          cancel(settling);
          ipcMain.removeAllListeners(IPC_CHANNELS.quickAccess);
          ipcMain.removeAllListeners(IPC_CHANNELS.quickAccessHide);
          ipcMain.removeAllListeners(IPC_CHANNELS.quickAccessOpenMain);
          ipcMain.removeHandler(IPC_CHANNELS.quickAccessPicture);
          ipcMain.removeHandler(IPC_CHANNELS.lookingAt);
          ipcMain.removeHandler(IPC_CHANNELS.setLookingAt);
          ipcMain.removeHandler(IPC_CHANNELS.askScreenAccess);
          app.off("browser-window-focus", windowFocused);
          stopRepainting();
          screen.off("display-metrics-changed", displaysChanged);
          screen.off("display-removed", displaysChanged);
          if (!main.isDestroyed()) {
            main.off("closed", mainClosed);
            main.webContents.off("render-process-gone", mainGone);
            main.webContents.off("did-finish-load", mainLoaded);
          }
          if (!window.isDestroyed()) window.destroy();
        },
      };
    }),
    ({ release }) => Effect.sync(release),
  );

  return { toggle, ask, owns, putAway, take, unload } satisfies QuickAccess;
});
