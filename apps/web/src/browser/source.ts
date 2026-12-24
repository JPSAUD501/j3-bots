// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserViewState, J3Client } from "@j3-bots/client-runtime";

/**
 * Where the shell's views of a bot's browser come from: the client runtime
 * in a build, a sample in the gallery and in development. `pairing` is this
 * device, which says whether a hold on a tab is its own; `sharedBrowser`
 * says whether the server shares its tabs, which lists every tab, lets the
 * person open and close them, and changes what using a page sends
 * (`usePageUse`); `browserHolds`, whether the desktop's browser may have the
 * bots wait on a tab without a view of it. `devices` names the computer a tab
 * runs on; `bookmarks` and `tabGroups`, the saved tab groups, are the
 * person's, which the server keeps. `signOutSite` clears what a site keeps in
 * the browser, in its settings.
 * `personLogins` says whether the server saves and fills the person's own
 * logins in a desktop's browser, `siteSignIns` whether it signs in with them
 * where a site asks over HTTP, `passwordCheckup` whether it warns after a
 * sign-in with a leaked password, `addresses` their addresses and `cards`
 * their cards.
 */
export type BrowserSource = Pick<
  J3Client,
  | "openBrowserTabs"
  | "openAllBrowserTabs"
  | "openBrowserTab"
  | "closeBrowserTab"
  | "holdBrowserTab"
  | "openBrowserView"
  | "pairing"
  | "sharedBrowser"
  | "browserHolds"
  | "personLogins"
  | "siteSignIns"
  | "passwordCheckup"
  | "addresses"
  | "cards"
  | "devices"
  | "bookmarks"
  | "readingList"
  | "tabGroups"
  | "signOutSite"
>;

/** Whether a view is, or soon will be, showing the page. */
const opening = (state: BrowserViewState): boolean => {
  switch (state.status._tag) {
    case "connecting":
    case "live":
    case "reconnecting":
    case "paused":
      return true;
    case "gone":
    case "setup-needed":
    case "replaced":
    case "failed":
      return false;
  }
};

/** Whether this device holds the tab the view shows, or will once it reconnects. */
export const holds = (state: BrowserViewState): boolean =>
  opening(state) && state.control?.controller === "you";
