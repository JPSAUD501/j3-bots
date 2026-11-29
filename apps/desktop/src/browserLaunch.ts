// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import { app, type BrowserWindow, Menu } from "electron";
import { APP_ID } from "./identity.ts";
import { launchCommand, windowsCommandLine } from "./restart.ts";

// J3 Browser: the app's browser started from the system as a browser of its
// own, beside J3 Bots. Every way in starts the app with `--browser`, or hands
// the switch to the app already running (main.ts), which opens the browser's
// own window, or brings it forward, without the main window:
//
// - Windows: a Start menu entry the installer adds (installer.nsh), the jump
//   list's task, and the browser window's own taskbar button, which groups
//   apart from J3 Bots' and pins as J3 Browser.
// - Linux: an action of the deb's desktop entry (electron-builder.yml), which
//   the dock's and the app grid's menu on the app offer.
// - macOS: the dock's menu on the app.
//
// The name is the product's, so it is not translated.

/** The switch that opens the app's browser in its own window. */
export const BROWSER_SWITCH = "--browser";

/** The name the system shows for the app's browser. */
export const BROWSER_NAME = "J3 Browser";

/** Whether a launch, with `args`, asks for the browser's own window. */
export const opensBrowser = (args: ReadonlyArray<string>): boolean => args.includes(BROWSER_SWITCH);

/**
 * Gives the browser's own window its own place on Windows' taskbar, apart
 * from J3 Bots' (the id the installer's J3 Browser entry carries): pinned, it
 * starts the browser again. Nothing elsewhere.
 */
export const markBrowserWindow = (window: BrowserWindow): void => {
  if (process.platform !== "win32") return;
  window.setAppDetails({
    appId: `${APP_ID}.browser`,
    appIconPath: process.execPath,
    appIconIndex: 0,
    relaunchCommand: windowsCommandLine([...launchCommand(), BROWSER_SWITCH]),
    relaunchDisplayName: BROWSER_NAME,
  });
};

/**
 * Offers J3 Browser from the app's own place in the system for as long as the
 * scope lasts: the jump list's task on Windows, the dock's menu on macOS.
 * `open` is what the dock's item does; the jump list starts the app with the
 * switch, which a running app is handed.
 */
export const serve = Effect.fn("desktop.browserLaunch")(function* (open: () => void) {
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      if (process.platform === "win32") {
        const [program = process.execPath, ...args] = launchCommand();
        app.setUserTasks([
          {
            program,
            arguments: windowsCommandLine([...args, BROWSER_SWITCH]),
            title: BROWSER_NAME,
            description: BROWSER_NAME,
            iconPath: process.execPath,
            iconIndex: 0,
          },
        ]);
      }
      app.dock?.setMenu(Menu.buildFromTemplate([{ label: BROWSER_NAME, click: open }]));
    }),
    () =>
      Effect.sync(() => {
        if (process.platform === "win32") app.setUserTasks([]);
        app.dock?.setMenu(Menu.buildFromTemplate([]));
      }),
  );
});
