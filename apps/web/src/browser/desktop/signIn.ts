// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserHelpEntry } from "@j3-bots/contracts";
import type { DesktopBrowserTab } from "@j3-bots/desktop-bridge";
import type { DesktopBrowserBridge } from "../../live/desktop";

// A sign-in a bot asks the person for happens, in the desktop app, in a tab
// of the person's own that no bot is on: no automation drives the page while
// they sign in, and it says so (decision 0112). The shared sign-ins then
// carry the session to the bot's tab. So does a passkey a page asks for in a
// tab this app does not run, as the server's browser, which has none to give
// (decision 0145). Any other step, a code, a check that a person is there or
// a passkey this app's own tab asks for, is done in the bot's own tab.

/**
 * Where the person signs in for a bot's card: for a `login` card, the page
 * of the bot's tab when it runs in this app, otherwise the card's site over
 * `https`, as the card keeps only the site's name; for a `passkey` card, the
 * card's site, only when the bot's tab runs elsewhere. Null for any other
 * step, and for a card that names no site.
 */
export const signInAddress = (
  card: BrowserHelpEntry,
  tabs: ReadonlyArray<DesktopBrowserTab>,
): string | null => {
  const here = tabs.find((tab) => tab.ref === card.tab && !tab.private);
  const site = card.site === "" ? null : `https://${card.site}/`;
  if (card.reason === "passkey") return here === undefined ? site : null;
  if (card.reason !== "login") return null;
  const page = here?.url ?? "";
  if (URL.canParse(page)) {
    const { protocol } = new URL(page);
    if (protocol === "https:" || protocol === "http:") return page;
  }
  return site;
};

/**
 * Opens the card's sign-in in a new tab of the person's own, in front in the
 * desktop app's browser window, when the card asks for one (`signInAddress`).
 * False, opening nothing, for any other card.
 */
export const openSignInTab = (
  browser: DesktopBrowserBridge,
  card: BrowserHelpEntry,
  tabs: ReadonlyArray<DesktopBrowserTab>,
): boolean => {
  const address = signInAddress(card, tabs);
  if (address === null) return false;
  browser.command({ _tag: "open", input: address, private: false });
  return true;
};
