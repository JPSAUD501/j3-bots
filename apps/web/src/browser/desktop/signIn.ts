// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserHelpEntry } from "@j3-bots/contracts";
import type { DesktopBrowserTab } from "@j3-bots/desktop-bridge";
import type { DesktopBrowserBridge } from "../../live/desktop";

// A sign-in a bot asks the person for happens, in the desktop app, in a tab
// of the person's own that no bot is on: no automation drives the page while
// they sign in, and it says so (decision 0112). The shared sign-ins then
// carry the session to the bot's tab. Any other step, a code or a check
// that a person is there, is done in the bot's own tab.

/**
 * Where the person signs in for a bot's `login` card: the page of the bot's
 * tab when it runs in this app, otherwise the card's site over `https`, as
 * the card keeps only the site's name. Null for any other step, and for a
 * card that names no site.
 */
export const signInAddress = (
  card: BrowserHelpEntry,
  tabs: ReadonlyArray<DesktopBrowserTab>,
): string | null => {
  if (card.reason !== "login") return null;
  const page = tabs.find((tab) => tab.ref === card.tab && !tab.private)?.url ?? "";
  if (URL.canParse(page)) {
    const { protocol } = new URL(page);
    if (protocol === "https:" || protocol === "http:") return page;
  }
  return card.site === "" ? null : `https://${card.site}/`;
};

/**
 * Opens the card's sign-in in a new tab of the person's own, in front of the
 * browser beside the conversation, in the desktop app's `browser`, when the
 * card asks for a sign-in. False, opening nothing, for any other card.
 */
export const openSignInTab = (
  browser: DesktopBrowserBridge,
  card: BrowserHelpEntry,
  tabs: ReadonlyArray<DesktopBrowserTab>,
): boolean => {
  const address = signInAddress(card, tabs);
  if (address === null) return false;
  browser.command({ _tag: "open", input: address, private: false, place: "panel" });
  return true;
};
