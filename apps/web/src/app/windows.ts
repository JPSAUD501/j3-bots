// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The web client's windows: the app, the desktop app's own windows, a Mini
 * App, the page Telegram opens in a bot's Telegram conversation, and the
 * page a phone opens to set up the Android app, each a page of its own at
 * its path. Each one loads only the sentences its code
 * can show (i18n/plugin.ts).
 */
export const WINDOWS = [
  "app",
  "quick",
  "record",
  "browser",
  "app-window",
  "mini-app",
  "setup",
  "screen-bar",
  "screen-marks",
] as const;
export type WebWindow = (typeof WINDOWS)[number];

/**
 * The route each window's pages are under (src/routes): `/quick` for quick
 * access, and so on. The app's pages are under its layout, `_app`, and so
 * is every page no other window has.
 */
export const WINDOW_ROUTES: Readonly<Record<WebWindow, string>> = {
  app: "_app",
  quick: "quick",
  record: "record",
  browser: "browser",
  "app-window": "app-window",
  "mini-app": "telegram",
  setup: "setup",
  "screen-bar": "screen-bar",
  "screen-marks": "screen-marks",
};

/** The window a page at `pathname` is part of. */
export const windowOf = (pathname: string): WebWindow =>
  WINDOWS.find(
    (each) =>
      each !== "app" &&
      (pathname === `/${WINDOW_ROUTES[each]}` || pathname.startsWith(`/${WINDOW_ROUTES[each]}/`)),
  ) ?? "app";
