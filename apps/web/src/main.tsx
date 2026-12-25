// SPDX-License-Identifier: AGPL-3.0-or-later
import "./index.css";

import { MINI_APP_PAGE } from "@j3-bots/contracts";
import {
  QUICK_ACCESS_PATH,
  RECORDER_PATH,
  SCREEN_BAR_PATH,
  SCREEN_MARKS_PATH,
} from "@j3-bots/desktop-bridge";
import { RouterProvider, SearchParamError } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { windowOf } from "./app/windows";
import { reloadOnce } from "./lib/startAgain";
import { listenForAppLinks } from "./live/appLinks";
import { desktop } from "./live/desktop";
import { listenForNotificationClicks } from "./live/notificationAnswers";
import { isNotingError, listenForErrors, noteError } from "./live/reports/errors";
import {
  LinkedPairingCode,
  linkedCode,
  takeAndroidSetupCode,
  takePairingCode,
} from "./live/pairingLink";
import { makeRouter } from "./router";

const root = document.getElementById("root");
if (root === null) throw new Error("index.html has no #root element.");

/** A Mini App's page, which Telegram opens: it is no app to install, and opens no conversation. */
const miniApp = window.location.pathname === MINI_APP_PAGE;

// Keeps the app shell for offline launch (pwa/serviceWorker.ts). Development
// has none, browsers offer none outside a secure context (HTTPS, or
// localhost), and the desktop app ships the shell itself.
if (import.meta.env.PROD && desktop === null && !miniApp && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch((error: unknown) => {
      // The app works without it; it only cannot open offline.
      // @effect-diagnostics-next-line globalConsole:off
      console.warn("The service worker did not register.", error);
    });
  });
}

/** The desktop app's small windows, each of which shows one thing. */
const smallWindows: ReadonlyArray<string> = [
  QUICK_ACCESS_PATH,
  RECORDER_PATH,
  SCREEN_BAR_PATH,
  SCREEN_MARKS_PATH,
];

// Links to the app and clicks on notifications are the main window's to
// take, never one of those or a Mini App's.
if (!smallWindows.includes(window.location.pathname) && !miniApp) {
  // Before the page finishes loading: a window the service worker opened for a
  // notification click is handed the click then.
  listenForNotificationClicks(desktop);
  // The desktop app hands over the links it was opened with as soon as the page listens.
  listenForAppLinks(desktop);
}

// A build replaced while this page was open has deleted the scripts it would load
// next; loading the page again picks up the new build. One that is still missing
// after that breaks only the part that wanted it.
window.addEventListener("vite:preloadError", () => {
  if (!isNotingError()) reloadOnce();
});

// A pairing link's page (`/pair`) leaves the address bar before the router reads
// it. The desktop app's page is its own, never a link's: the app gives it the
// pairing the operator confirmed from a link to its server (`appLinks.ts`).
// The Android setup page (`/setup/android`) keeps its path and leaves its code the same way.
const pageCode =
  desktop === null
    ? (takePairingCode(window.location.href, window.history) ??
      takeAndroidSetupCode(window.location.href, window.history))
    : null;
const confirmed = desktop?.pairing ?? null;
const linked = linkedCode(
  pageCode !== null
    ? { code: pageCode, confirmedName: null }
    : confirmed === null
      ? null
      : { code: confirmed.code, confirmedName: confirmed.name },
  window,
);
const router = makeRouter();

// A Mini App and the phone's setup page have no way to tell the server of an error.
if (!miniApp && windowOf(window.location.pathname) !== "setup") listenForErrors();

createRoot(root, {
  // What broke is behind a calm screen (components/PageBroke.tsx); the console says what it was.
  onCaughtError: (error) => {
    // An address that says nothing the app knows is no error of its own.
    if (error instanceof SearchParamError) return;
    // @effect-diagnostics-next-line globalConsole:off
    console.error(error);
    noteError(error);
  },
}).render(
  <StrictMode>
    <LinkedPairingCode value={linked}>
      <RouterProvider router={router} />
    </LinkedPairingCode>
  </StrictMode>,
);
