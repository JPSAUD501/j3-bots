// SPDX-License-Identifier: AGPL-3.0-or-later
import { browserIconArt } from "@j3-bots/design-tokens";
import { desktopIcon, renderAppIcon } from "@j3-bots/design-tokens/raster";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import type { BrowserAppId } from "@j3-bots/desktop-bridge";
import { app, type BrowserWindow, Menu, nativeImage } from "electron";
import { BROWSER_SWITCH } from "./browserSwitch.ts";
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
// - macOS: the dock's menu on the app, which lists the sites installed as
//   apps too (decision 0175): a Mac has no shortcut of its own for one.
//
// The name is the product's, so it is not translated. Its icon is a white
// window on J3 Bots' plate with the same pair of bots at the bottom of its
// page (packages/design-tokens, `browserIconArt`), so its taskbar button and
// its window are told apart from J3 Bots'.

/** The name the system shows for the app's browser. */
export const BROWSER_NAME = "J3 Browser";

/**
 * J3 Browser's icon file (packages/design-tokens, `generate`), which Windows
 * takes by path for the browser's window, the taskbar's pin and the jump
 * list: among the installed app's resources (electron-builder.yml), as the
 * Start menu's entry does (installer.nsh), and where it is generated for a
 * build run from the repository.
 */
export const browserIconFile: Effect.Effect<string, never, Path.Path> = Effect.gen(function* () {
  const path = yield* Path.Path;
  return app.isPackaged
    ? path.join(process.resourcesPath, "browser.ico")
    : path.join(
        app.getAppPath(),
        "..",
        "..",
        "packages",
        "design-tokens",
        "generated",
        "icons",
        "browser.ico",
      );
});

/**
 * Marks the browser's own window as J3 Browser. On Windows it gets its own
 * place on the taskbar, apart from J3 Bots' (the id the installer's J3
 * Browser entry carries), which pinned starts the browser again, and its
 * icon. Linux shows the window with the icon it is given, as J3 Bots' window
 * (main.ts). macOS shows the app's own.
 */
export const markBrowserWindow = (window: BrowserWindow, iconFile: string): void => {
  if (process.platform === "linux") {
    window.setIcon(
      nativeImage.createFromBuffer(Buffer.from(renderAppIcon(desktopIcon(256), browserIconArt))),
    );
    return;
  }
  if (process.platform !== "win32") return;
  window.setIcon(iconFile);
  window.setAppDetails({
    appId: `${APP_ID}.browser`,
    appIconPath: iconFile,
    appIconIndex: 0,
    relaunchCommand: windowsCommandLine([...launchCommand(), BROWSER_SWITCH]),
    relaunchDisplayName: BROWSER_NAME,
  });
};

/**
 * Offers J3 Browser from the app's own place in the system for as long as the
 * scope lasts: the jump list's task on Windows, the dock's menu on macOS.
 * `open` is what the dock's item does; the jump list starts the app with the
 * switch, which a running app is handed. The dock's menu lists `installed`'s
 * apps after it, each of which opens a window of the app, as they change.
 */
export const serve = Effect.fn("desktop.browserLaunch")(function* (
  open: () => void,
  installed: {
    readonly apps: () => ReadonlyArray<{ readonly id: BrowserAppId; readonly name: string }>;
    readonly launchApp: (app: BrowserAppId) => void;
    readonly onAppsChanged: (listener: () => void) => void;
  },
) {
  const iconFile = yield* browserIconFile;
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
            iconPath: iconFile,
            iconIndex: 0,
          },
        ]);
      }
      const dockMenu = () => {
        const apps = installed.apps();
        app.dock?.setMenu(
          Menu.buildFromTemplate([
            { label: BROWSER_NAME, click: open },
            ...(apps.length === 0 ? [] : [{ type: "separator" as const }]),
            ...apps.map(({ id, name }) => ({ label: name, click: () => installed.launchApp(id) })),
          ]),
        );
      };
      dockMenu();
      if (process.platform === "darwin") installed.onAppsChanged(dockMenu);
    }),
    () =>
      Effect.sync(() => {
        if (process.platform === "win32") app.setUserTasks([]);
        app.dock?.setMenu(Menu.buildFromTemplate([]));
      }),
  );
});
