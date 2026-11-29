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
  ipcMain,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  nativeTheme,
} from "electron";

// The main window and the browser's own window have no title bar: their
// controls share the page's top row, as a browser's share its tab strip. On Windows and Linux the system's
// minimize, maximize and close are drawn over the row's end on no fill of
// their own (Window Controls Overlay), so the row's color shows through them
// in any theme, and the page keeps that corner free with
// `env(titlebar-area-*)`. Their symbols take the theme's text color and the
// row's height, which the page reports as they change. On macOS the traffic
// lights are set in the row's start. A window's title is still set, for the
// taskbar and the window switcher.

/** No fill: the page's row shows through the controls. */
const CLEAR = "#00000000";

/** The height of macOS's window buttons, centered in the row (not seen on a Mac). */
const TRAFFIC_LIGHT = 16;

/** The text's color in the theme the windows are in, before a page says which its theme has. */
const stockSymbols = () =>
  hexColor(colors.foreground[nativeTheme.shouldUseDarkColors ? "dark" : "light"]);

/** The windows made with their controls in their page's top row, which a report may draw. */
const overlaid = new WeakSet<BrowserWindow>();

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
    ...(process.platform === "darwin"
      ? {
          // The overlay's height tells the page where the lights are; the position sets them in the row.
          titleBarOverlay: { height: row },
          trafficLightPosition: { x: 16, y: Math.round((row - TRAFFIC_LIGHT) / 2) },
        }
      : { titleBarOverlay: { color: CLEAR, symbolColor: stockSymbols(), height: row } }),
  });
  overlaid.add(window);
  return window;
};

const decodeReport = Schema.decodeUnknownOption(WindowControlsReport);

interface Options {
  /** Whether an IPC message comes from the top frame of one of the app's own pages. */
  readonly fromApp: (event: IpcMainEvent | IpcMainInvokeEvent) => boolean;
}

/**
 * Takes each page's report of its top row and the theme's text color, and
 * draws its window's controls to match: the row's height at the page's zoom,
 * so they fill it whatever the zoom, and the symbols in the theme's color.
 * macOS draws its traffic lights itself, in the place the window opened with.
 */
export const serve = Effect.fn("desktop.windowControls.serve")(function* ({ fromApp }: Options) {
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      ipcMain.on(IPC_CHANNELS.windowControls, (event, report: unknown) => {
        const decoded = decodeReport(report);
        if (process.platform === "darwin" || !fromApp(event) || Option.isNone(decoded)) return;
        const window = BrowserWindow.fromWebContents(event.sender);
        // Quick access and the recorder's control are frameless: they have no controls to draw.
        if (window === null || window.isDestroyed() || !overlaid.has(window)) return;
        window.setTitleBarOverlay({
          color: CLEAR,
          symbolColor: decoded.value.symbols,
          height: Math.round(decoded.value.row * event.sender.getZoomFactor()),
        });
      });
    }),
    () => Effect.sync(() => ipcMain.removeAllListeners(IPC_CHANNELS.windowControls)),
  );
});
