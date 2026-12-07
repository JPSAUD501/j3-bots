// SPDX-License-Identifier: AGPL-3.0-or-later
import { siteOf } from "@j3-bots/client-runtime/presentation";
import { BookmarkUrl, type BrowserTabRef } from "@j3-bots/contracts";
import {
  type BrowserInternalPage,
  type BrowserShortcut,
  type BrowserWindowId,
  type DesktopBrowserCommand,
  type DesktopBrowserTab,
  type DesktopTabGroup,
  type TabGroupColor,
} from "@j3-bots/desktop-bridge";
import type { I18n, KeyWith } from "@j3-bots/i18n";
import * as Schema from "effect/Schema";

// A tab's own menu, as the strip opens it on a right-click: what any browser
// offers there, each entry a command the person could give otherwise. The
// browser window's page draws it, over the tab's still, as it draws the page's menu.

/**
 * What a row does: a command, or what a shortcut does in the window's page,
 * for what the page opens itself, as a dialog.
 */
type TabMenuAction =
  | { readonly _tag: "command"; readonly command: DesktopBrowserCommand }
  | { readonly _tag: "shortcut"; readonly shortcut: BrowserShortcut };

/** A row that does something. */
interface TabMenuItem {
  readonly kind: "item";
  readonly label: string;
  readonly does: TabMenuAction;
  readonly enabled: boolean;
  /** The color of the group the row puts the tab in. */
  readonly swatch?: TabGroupColor;
}

/** A row, or a line between rows: what a submenu holds. */
export type TabMenuLeaf = TabMenuItem | { readonly kind: "separator" };

/** A row of the menu itself: a leaf, or a submenu of leaves. */

export type TabMenuEntry =
  | TabMenuLeaf
  | {
      readonly kind: "submenu";
      readonly label: string;
      readonly entries: ReadonlyArray<TabMenuLeaf>;
    };

/** Another window open, which the menu can move the tab to. */
export interface OtherWindow {
  readonly id: BrowserWindowId;
  /** The name the person gave it, or empty. */
  readonly name: string;
  /** Its tab in front, which names it while it has no name of its own. */
  readonly front: DesktopBrowserTab | null;
  /** How many tabs it holds. */
  readonly tabs: number;
}

const isBookmarkUrl = Schema.is(BookmarkUrl);

/**
 * A submenu's rows past its first two, the new group or window and the line
 * after it: two such submenus and the menu's own rows stay within what a
 * drawn menu holds (`MAX_MENU_ROWS`, a submenu's rows counted).
 */
const LISTED = 20;

/** What the app's own pages are called, as their tabs are. */
const PAGE_NAMES: Readonly<Record<BrowserInternalPage, KeyWith>> = {
  bookmarks: "desktopBrowser.library.bookmarks",
  history: "desktopBrowser.library.history",
  downloads: "desktopBrowser.downloads",
  sites: "desktopBrowser.permissions.settings",
  extensions: "desktopBrowser.extensions",
  search: "desktopBrowser.search.title",
};

/** `tab`'s name, as its tab in the strip shows it. */
const tabName = (tab: DesktopBrowserTab, { t }: I18n) => {
  if (tab.internal !== null) return t(PAGE_NAMES[tab.internal]);
  if (tab.title.trim() !== "" && tab.url !== "") return tab.title;
  return siteOf(tab.url) || t("desktopBrowser.newTab");
};

/** `window`'s name, as Chrome's tab menu lists it: its own, or its tab in front's and how many more. */
const windowName = (window: OtherWindow, i18n: I18n) => {
  if (window.name !== "") return window.name;
  const tab = window.front === null ? i18n.t("desktopBrowser.newTab") : tabName(window.front, i18n);
  const more = window.tabs - 1;
  return more > 0 ? i18n.plural("desktopBrowser.tabStrip.windowWith", more, { tab }) : tab;
};

/** What reopening opens again, by what was closed last. */
const REOPEN = {
  tab: "desktopBrowser.menu.reopen",
  group: "desktopBrowser.menu.reopenGroup",
  window: "desktopBrowser.menu.reopenWindow",
} as const;

/**
 * The menu of `tab`, with `here` every tab of its window in order, `groups`
 * that window's groups and `elsewhere` the other windows of its kind open,
 * the one used last first. `lastClosed`: what was closed last in a window of
 * its kind, which can be opened again, if anything.
 */
export const tabMenuOf = (
  tab: DesktopBrowserTab,
  here: ReadonlyArray<DesktopBrowserTab>,
  groups: ReadonlyArray<DesktopTabGroup>,
  elsewhere: ReadonlyArray<OtherWindow>,
  lastClosed: keyof typeof REOPEN | null,
  i18n: I18n,
): ReadonlyArray<TabMenuEntry> => {
  const { t } = i18n;
  const item = (label: string, command: DesktopBrowserCommand, enabled = true): TabMenuItem => ({
    kind: "item",
    label,
    does: { _tag: "command", command },
    enabled,
  });
  const separator: TabMenuLeaf = { kind: "separator" };
  const on: { readonly tab: BrowserTabRef } = { tab: tab.ref };
  const index = here.findIndex((each) => each.ref === tab.ref);
  // Closing many leaves the pinned tabs: they close only one at a time, from here.
  const closable = (each: DesktopBrowserTab) => each.ref !== tab.ref && !each.pinned;
  const others = groups.filter((group) => group.id !== tab.group);
  // A window's only tab would leave it empty for another just like it.
  const toNewWindow = item(
    t("desktopBrowser.tabStrip.toNewWindow"),
    { _tag: "moveToWindow", ...on, to: null },
    here.length > 1,
  );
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
    // As in Chrome, the other windows open are a submenu, after a new one, once there are any.
    elsewhere.length === 0
      ? toNewWindow
      : {
          kind: "submenu",
          label: t("desktopBrowser.tabStrip.toOtherWindow"),
          entries: [
            { ...toNewWindow, label: t("desktopBrowser.newWindow") },
            separator,
            ...elsewhere
              .slice(0, LISTED)
              .map((window) =>
                item(windowName(window, i18n), { _tag: "moveToWindow", ...on, to: window.id }),
              ),
          ],
        },
    separator,
    // So are the window's other groups, after a new one.
    others.length === 0
      ? item(t("desktopBrowser.tabGroups.addToNew"), { _tag: "groupTab", ...on, group: null })
      : {
          kind: "submenu",
          label: t("desktopBrowser.tabGroups.addToGroup"),
          entries: [
            item(t("desktopBrowser.tabGroups.newGroup"), { _tag: "groupTab", ...on, group: null }),
            separator,
            ...others.slice(0, LISTED).map((group): TabMenuItem => ({
              ...item(
                group.title === ""
                  ? t("desktopBrowser.tabGroups.unnamed", {
                      color: t(`avatar.color.${group.color}`),
                    })
                  : group.title,
                { _tag: "groupTab", ...on, group: group.id },
              ),
              swatch: group.color,
            })),
          ],
        },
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
    {
      kind: "item",
      label: t("desktopBrowser.library.allTabs.row"),
      does: { _tag: "shortcut", shortcut: "bookmarkAllTabs" },
      enabled: here.some((each) => isBookmarkUrl(each.url)),
    },
  ];
};
