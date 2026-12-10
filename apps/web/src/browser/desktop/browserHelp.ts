// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserHelpEntry } from "@j3-bots/contracts";
import type { DesktopBrowserTab } from "@j3-bots/desktop-bridge";
import type { DesktopBrowserBridge } from "../../live/desktop";

// Where a bot's request for help in its browser opens, in the desktop app
// (decision 0185). The person does the step in the bot's own tab when it runs
// in this app: while the card waits no bot works there, and its pages say no
// automation drives them. A sign-in or a passkey for a tab this app does not
// run, as the server's browser's, which has no key to give, opens in a tab of
// the person's own at the page the bot was on, and the shared sign-ins carry
// the session to the bot's tab. Any other step in such a tab is done in the
// viewer, over the bot's conversation.

/** Where the desktop app's browser opens a card, or none when the viewer shows it. */
type HelpPlace =
  | { readonly _tag: "bot-tab" }
  | { readonly _tag: "own-tab"; readonly address: string }
  | null;

/**
 * Where the person does a card's step in the desktop app's browser: in the
 * bot's tab when this app runs it; for a `login` or `passkey` card whose tab
 * runs elsewhere, in a tab of their own at the page the bot was on, or at the
 * card's site over `https` for a card from before cards kept the page. None
 * for any other step there, and for a card that names no page.
 */
export const helpPlace = (
  card: BrowserHelpEntry,
  tabs: ReadonlyArray<DesktopBrowserTab>,
): HelpPlace => {
  if (tabs.some((tab) => tab.ref === card.tab && !tab.private)) return { _tag: "bot-tab" };
  if (card.reason !== "login" && card.reason !== "passkey") return null;
  const address = card.page ?? (card.site === "" ? null : `https://${card.site}/`);
  return address === null ? null : { _tag: "own-tab", address };
};

/**
 * Opens the card's step in the desktop app's browser window, in front: the
 * bot's tab, or a new tab of the person's own (`helpPlace`). False, opening
 * nothing, when the viewer shows it.
 */
export const openHelpInBrowser = (
  browser: DesktopBrowserBridge,
  card: BrowserHelpEntry,
  tabs: ReadonlyArray<DesktopBrowserTab>,
): boolean => {
  const place = helpPlace(card, tabs);
  if (place === null) return false;
  browser.command(
    place._tag === "bot-tab"
      ? { _tag: "show", tab: card.tab }
      : { _tag: "open", input: place.address },
  );
  return true;
};
