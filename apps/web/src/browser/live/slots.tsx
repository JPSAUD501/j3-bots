// SPDX-License-Identifier: AGPL-3.0-or-later
import { deferred } from "../../lib/deferred";

// None of a bot's browser is in the app's first load: the live view and the
// wide viewer come once the page is idle, or once opened before that.

const liveView = deferred(() => import("./LiveView").then((module) => module.LiveView));

/** The browser below the wide layout: the phone's live view. */
export const LiveView = liveView.Component;

/** Fetches the live view ahead, so it opens at once. */
export const preloadLiveView = (): Promise<unknown> => liveView.preload();

const browserViewer = deferred(() =>
  import("../BrowserViewer").then((module) => module.BrowserViewer),
);

/** The bot's browser over the shell, in the wide layout. */
export const BrowserViewer = browserViewer.Component;

/** Fetches the wide layout's viewer ahead, so it opens at once. */
export const preloadBrowserViewer = (): Promise<unknown> => browserViewer.preload();
