// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserTabRef } from "@j3-bots/contracts";
import type {
  DesktopBrowserCommand,
  DesktopBrowserTab,
  DesktopTabGroup,
} from "@j3-bots/desktop-bridge";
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

/** How many other groups the menu offers to move a tab to, before the strip's own drag. */
const GROUPS_OFFERED = 8;

/** What reopening opens again, by what was closed last. */
const REOPEN = {
  tab: "desktopBrowser.menu.reopen",
  group: "desktopBrowser.menu.reopenGroup",
  window: "desktopBrowser.menu.reopenWindow",
} as const;

/**
 * The menu of `tab`, with `here` every tab of its window in order and
 * `groups` that window's groups. `lastClosed`: what was closed last in a
 * window of its kind, which can be opened again, if anything.
 */
export const tabMenuOf = (
  tab: DesktopBrowserTab,
  here: ReadonlyArray<DesktopBrowserTab>,
  groups: ReadonlyArray<DesktopTabGroup>,
  lastClosed: keyof typeof REOPEN | null,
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
  // Chrome's "Add tab to group" is a submenu; the drawn menu has none, so each group is a row.
  const others = groups.filter((group) => group.id !== tab.group).slice(0, GROUPS_OFFERED);
  return [
    // A new tab beside it is in its window, of that window's kind.
    item(t("desktopBrowser.tabStrip.newTabAfter"), { _tag: "open", beside: tab.ref }),
    separator,
    item(t("desktopBrowser.reload"), { _tag: "reload", ...on }),
    item(t("desktopBrowser.tabStrip.duplicate"), { _tag: "duplicate", ...on }, tab.url !== ""),
    separator,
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
    item(t("desktopBrowser.tabGroups.addToNew"), { _tag: "groupTab", ...on, group: null }),
    ...others.map((group) =>
      item(
        t("desktopBrowser.tabGroups.addTo", {
          group:
            group.title === ""
              ? t("desktopBrowser.tabGroups.unnamed", { color: t(`avatar.color.${group.color}`) })
              : group.title,
        }),
        { _tag: "groupTab", ...on, group: group.id },
      ),
    ),
    ...(tab.group === null
      ? []
      : [item(t("desktopBrowser.tabGroups.remove"), { _tag: "ungroupTab", ...on })]),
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
    item(t(REOPEN[lastClosed ?? "tab"]), { _tag: "reopen" }, lastClosed !== null),
  ];
};
