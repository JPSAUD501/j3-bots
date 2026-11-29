// SPDX-License-Identifier: AGPL-3.0-or-later
import { IPC_CHANNELS, WindowControlsReport } from "@j3-bots/desktop-bridge";
import { colors } from "@j3-bots/design-tokens";
import { hexColor } from "@j3-bots/design-tokens/raster";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  BrowserWindow,
  type BrowserWindowConstructorOptions,
  type Input,
  ipcMain,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  Menu,
  nativeTheme,
  type WebContents,
} from "electron";

// The main window and the browser's own window have no title bar: their
// controls share the page's top row, as a browser's share its tab strip. On
// Windows and Linux the system's minimize, maximize and close are drawn over
// the row's end on no fill of their own (Window Controls Overlay), so the
// row's color shows through them in any theme, and the page keeps that corner
// free with `env(titlebar-area-*)`. Their symbols take the color of the text of
// what lies under them, and the row's height, which the page reports as they
// change. On macOS the
// traffic lights are set in the row's start, centered in its height. A
// window's title is still set, for the taskbar and the window switcher.
//
// A window with no title bar has no menu bar on Windows and Linux either, so
// Alt on its own and F10, the keys that showed it, open the application menu
// under the row instead.

/** No fill: the page's row shows through the controls. */
const CLEAR = "#00000000";

/** Where macOS's window buttons start in the row, and their height, which is centered in it. */
const TRAFFIC_LIGHT = { inset: 16, height: 16 } as const;

const MAC = process.platform === "darwin";

/** The text's color in the theme the windows are in, before a page says which its theme has. */
const stockSymbols = () =>
  hexColor(colors.foreground[nativeTheme.shouldUseDarkColors ? "dark" : "light"]);

const lightsIn = (row: number) => ({
  x: TRAFFIC_LIGHT.inset,
  y: Math.round((row - TRAFFIC_LIGHT.height) / 2),
});

/** The windows made with their controls in their page's top row, and that row's height on screen. */
const rows = new WeakMap<BrowserWindow, number>();

/** Opens the application menu under `window`'s top row, where its menu bar was. */
const openMenu = (window: BrowserWindow) => {
  if (window.isDestroyed()) return;
  Menu.getApplicationMenu()?.popup({ window, x: 0, y: rows.get(window) ?? 0 });
};

/**
 * Opens the application menu as a menu bar opens, while `contents` has the
 * keys: on F10, and on Alt pressed and let go on its own, with no other key
 * or press between, so Alt in a shortcut stays the shortcut's. Its window is
 * asked for at each key, as a tab's may change.
 */
export const opensMenuFromKeys = (
  contents: WebContents,
  windowOf: () => BrowserWindow | null,
): void => {
  if (MAC) return;
  let altAlone = false;
  contents.on("before-input-event", (event, input: Input) => {
    const plain = !input.control && !input.meta && !input.shift;
    let opens = false;
    if (input.type === "keyDown" && input.key === "Alt") {
      if (!input.isAutoRepeat) altAlone = plain;
    } else if (input.type === "keyDown") {
      altAlone = false;
      opens = input.key === "F10" && plain && !input.alt;
    } else if (input.type === "keyUp" && input.key === "Alt") {
      opens = altAlone;
      altAlone = false;
    }
    if (!opens) return;
    const window = windowOf();
    if (window === null || !rows.has(window)) return;
    event.preventDefault();
    openMenu(window);
  });
  // A press between Alt and its release makes it part of something else, as a drag with Alt held.
  contents.on("before-mouse-event", () => {
    altAlone = false;
  });
};

/**
 * A window made with `options` and its controls in its page's top row, `row`
 * CSS pixels tall, their symbols in the stock text color of the theme the
 * windows are in until the page reports its theme's.
 */
export const windowWithControls = (
  row: number,
  options: BrowserWindowConstructorOptions,
): BrowserWindow => {
  const window = new BrowserWindow({
    ...options,
    titleBarStyle: "hidden",
    ...(MAC
      ? {
          // The overlay's height tells the page where the lights are; the position sets them in the row.
          titleBarOverlay: { height: row },
          trafficLightPosition: lightsIn(row),
        }
      : { titleBarOverlay: { color: CLEAR, symbolColor: stockSymbols(), height: row } }),
  });
  rows.set(window, row);
  opensMenuFromKeys(window.webContents, () => window);
  return window;
};

const decodeReport = Schema.decodeUnknownOption(WindowControlsReport);

interface Options {
  /** Whether an IPC message comes from the top frame of one of the app's own pages. */
  readonly fromApp: (event: IpcMainEvent | IpcMainInvokeEvent) => boolean;
}

/**
 * Takes each page's report of its top row and the text color under the controls, and
 * draws its window's controls to match, at the row's height at the page's
 * zoom, so they fill it whatever the zoom: on Windows and Linux the overlay,
 * its symbols in that color; on macOS the traffic lights, which the
 * system colors itself, centered in the row.
 */
export const serve = Effect.fn("desktop.windowControls.serve")(function* ({ fromApp }: Options) {
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      ipcMain.on(IPC_CHANNELS.windowControls, (event, report: unknown) => {
        const decoded = decodeReport(report);
        if (!fromApp(event) || Option.isNone(decoded)) return;
        const window = BrowserWindow.fromWebContents(event.sender);
        // Quick access and the recorder's control are frameless: they have no controls to draw.
        if (window === null || window.isDestroyed() || !rows.has(window)) return;
        const row = Math.round(decoded.value.row * event.sender.getZoomFactor());
        rows.set(window, row);
        if (MAC) {
          window.setWindowButtonPosition(lightsIn(row));
          return;
        }
        window.setTitleBarOverlay({
          color: CLEAR,
          symbolColor: decoded.value.symbols,
          height: row,
        });
      });
    }),
    () => Effect.sync(() => ipcMain.removeAllListeners(IPC_CHANNELS.windowControls)),
  );
});
