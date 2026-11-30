// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserTabRef } from "@j3-bots/contracts";
import type { DesktopBrowserCommand, DesktopBrowserTab } from "@j3-bots/desktop-bridge";
import type { I18n } from "@j3-bots/i18n";

// A tab's own menu, as the strip opens it on a right-click: what any browser
// offers there, each entry a command the person could give otherwise. The
// browser window's page draws it, over the tab's still, as it draws the page's menu.

export type TabMenuEntry =
  | {
      readonly kind: "item";
      readonly label: string;
      readonly command: DesktopBrowserCommand;
      readonly enabled: boolean;
    }
  | { readonly kind: "separator" };

/**
 * The menu of `tab`, with `here` every tab of its window in order.
 * `canReopen`: a closed tab can be opened again.
 */
export const tabMenuOf = (
  tab: DesktopBrowserTab,
  here: ReadonlyArray<DesktopBrowserTab>,
  canReopen: boolean,
  { t }: I18n,
): ReadonlyArray<TabMenuEntry> => {
  const item = (label: string, command: DesktopBrowserCommand, enabled = true): TabMenuEntry => ({
    kind: "item",
    label,
    command,
    enabled,
  });
  const separator: TabMenuEntry = { kind: "separator" };
  const on: { readonly tab: BrowserTabRef } = { tab: tab.ref };
  const index = here.findIndex((each) => each.ref === tab.ref);
  // Closing many leaves the pinned tabs: they close only one at a time, from here.
  const closable = (each: DesktopBrowserTab) => each.ref !== tab.ref && !each.pinned;
  return [
    // A new tab beside it is as private as it is, as Chrome's beside an incognito one.
    item(t("desktopBrowser.tabStrip.newTabAfter"), {
      _tag: "open",
      private: tab.private,
      beside: tab.ref,
    }),
    separator,
    item(t("desktopBrowser.reload"), { _tag: "reload", ...on }),
    item(t("desktopBrowser.tabStrip.duplicate"), { _tag: "duplicate", ...on }, tab.url !== ""),
    tab.pinned
      ? item(t("desktopBrowser.tabStrip.unpin"), { _tag: "pin", ...on, pinned: false })
      : item(t("desktopBrowser.tabStrip.pin"), { _tag: "pin", ...on, pinned: true }),
    tab.muted
      ? item(t("desktopBrowser.tabStrip.unmute"), { _tag: "mute", ...on, muted: false })
      : item(t("desktopBrowser.tabStrip.mute"), { _tag: "mute", ...on, muted: true }),
    // A window's only tab would leave it empty for another just like it.
    item(
      t("desktopBrowser.tabStrip.toNewWindow"),
      { _tag: "moveToWindow", ...on, to: null },
      here.length > 1,
    ),
    separator,
    item(t("desktopBrowser.closeTab"), { _tag: "close", ...on }),
    item(
      t("desktopBrowser.tabStrip.closeOthers"),
      { _tag: "closeOthers", ...on },
      here.some(closable),
    ),
    item(
      t("desktopBrowser.tabStrip.closeAfter"),
      { _tag: "closeToRight", ...on },
      here.slice(index + 1).some(closable),
    ),
    separator,
    item(t("desktopBrowser.menu.reopen"), { _tag: "reopen" }, canReopen),
  ];
};
