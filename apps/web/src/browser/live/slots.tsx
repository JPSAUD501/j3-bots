// SPDX-License-Identifier: AGPL-3.0-or-later
import { deferred } from "../../lib/deferred";

// What a conversation shows of a bot's browser before anyone opens it is all
// of it the app's first load carries: the browsing bar. The live view and
// the wide viewer come once wanted.

const liveView = deferred(() => import("./LiveView").then((module) => module.LiveView));

/** The browser below the wide layout: the phone's live view. */
export const LiveView = liveView.Component;

/** Fetches the live view ahead, once a bot is on a tab to open in it. */
export const preloadLiveView = (): void => {
  liveView.preload().catch(() => undefined);
};

const browserViewer = deferred(() =>
  import("../BrowserViewer").then((module) => module.BrowserViewer),
);

/** The browser beside the conversation, in the wide layout. */
export const BrowserViewer = browserViewer.Component;

/** Fetches the wide layout's viewer ahead, once the bot has a tab to open in it. */
export const preloadBrowserViewer = (): void => {
  browserViewer.preload().catch(() => undefined);
};
