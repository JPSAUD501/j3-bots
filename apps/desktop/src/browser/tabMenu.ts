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
  type TabGroupId,
} from "@j3-bots/desktop-bridge";
import type { I18n, KeyWith } from "@j3-bots/i18n";
import * as Schema from "effect/Schema";

// A tab's own menu, as the strip opens it on a right-click: what any browser
// offers there, each entry a command the person could give otherwise. The
// browser window's page draws it, over the tab's still, as it draws the page's menu.

/**
 * What a row does: commands, one after another; what a shortcut does in the
 * window's page, for what the page opens itself, as a dialog; or moving tabs
 * together to a window (a new one for `null`) or a group (likewise), which
 * no one command does for many.
 */
export type TabMenuAction =
  | { readonly _tag: "commands"; readonly commands: ReadonlyArray<DesktopBrowserCommand> }
  | { readonly _tag: "shortcut"; readonly shortcut: BrowserShortcut }
  | {
      readonly _tag: "toWindow";
      readonly tabs: ReadonlyArray<BrowserTabRef>;
      readonly to: BrowserWindowId | null;
    }
  | {
      readonly _tag: "toGroup";
      readonly tabs: ReadonlyArray<BrowserTabRef>;
      readonly group: TabGroupId | null;
    };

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
  apps: "desktopBrowser.apps",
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
 * the one used last first. `selection`: the tabs it acts on, in order, as Chrome's does:
 * those selected, for a tab among them, else `tab` alone. `lastClosed`: what
 * was closed last in a window of
 * its kind, which can be opened again, if anything.
 */
export const tabMenuOf = (
  tab: DesktopBrowserTab,
  selection: ReadonlyArray<DesktopBrowserTab>,
  here: ReadonlyArray<DesktopBrowserTab>,
  groups: ReadonlyArray<DesktopTabGroup>,
  elsewhere: ReadonlyArray<OtherWindow>,
  lastClosed: keyof typeof REOPEN | null,
  i18n: I18n,
): ReadonlyArray<TabMenuEntry> => {
  const { t } = i18n;
  const doing = (label: string, does: TabMenuAction, enabled = true): TabMenuItem => ({
    kind: "item",
    label,
    does,
    enabled,
  });
  const item = (label: string, command: DesktopBrowserCommand, enabled = true): TabMenuItem =>
    doing(label, { _tag: "commands", commands: [command] }, enabled);
  /** A row doing `make` for each tab it acts on. */
  const each = (
    label: string,
    make: (tab: DesktopBrowserTab) => DesktopBrowserCommand | null,
    enabled = true,
  ): TabMenuItem =>
    doing(label, { _tag: "commands", commands: acting.flatMap((on) => make(on) ?? []) }, enabled);
  const separator: TabMenuLeaf = { kind: "separator" };
  const acting = selection.length === 0 ? [tab] : selection;
  const many = acting.length > 1;
  const refs = acting.map((on) => on.ref);
  const chosen = new Set(refs);
  const last = acting.at(-1) ?? tab;
  const after = here.findIndex((on) => on.ref === last.ref);
  // Closing many leaves the pinned tabs: they close only one at a time, from here.
  const closable = (on: DesktopBrowserTab) => !chosen.has(on.ref) && !on.pinned;
  // The group they are all in, which the menu does not offer again.
  const sharedGroup = acting.every((on) => on.group === tab.group) ? tab.group : null;
  const others = groups.filter((group) => group.id !== sharedGroup);
  const allPinned = acting.every((on) => on.pinned);
  const allMuted = acting.every((on) => on.muted);
  // A window left with no tab would close for another just like it.
  const toNewWindow = doing(
    t(many ? "desktopBrowser.tabStrip.toNewWindowMany" : "desktopBrowser.tabStrip.toNewWindow"),
    { _tag: "toWindow", tabs: refs, to: null },
    here.length > acting.length,
  );
  const toGroup = (group: TabGroupId | null): TabMenuAction => ({
    _tag: "toGroup",
    tabs: refs,
    group,
  });
  return [
    // A new tab after the last of them is in its window, of that window's kind.
    item(t("desktopBrowser.tabStrip.newTabAfter"), { _tag: "open", beside: last.ref }),
    separator,
    each(t("desktopBrowser.reload"), (on) => ({ _tag: "reload", tab: on.ref })),
    each(
      t("desktopBrowser.tabStrip.duplicate"),
      (on) => (on.url === "" ? null : { _tag: "duplicate", tab: on.ref }),
      acting.some((on) => on.url !== ""),
    ),
    separator,
    // As in Chrome: all pinned, they are unpinned; else each not pinned is pinned.
    allPinned
      ? each(
          t(many ? "desktopBrowser.tabStrip.unpinMany" : "desktopBrowser.tabStrip.unpin"),
          (on) => ({ _tag: "pin", tab: on.ref, pinned: false }),
        )
      : each(t(many ? "desktopBrowser.tabStrip.pinMany" : "desktopBrowser.tabStrip.pin"), (on) =>
          on.pinned ? null : { _tag: "pin", tab: on.ref, pinned: true },
        ),
    allMuted
      ? each(
          t(many ? "desktopBrowser.tabStrip.unmuteMany" : "desktopBrowser.tabStrip.unmute"),
          (on) => ({ _tag: "mute", tab: on.ref, muted: false }),
        )
      : each(t(many ? "desktopBrowser.tabStrip.muteMany" : "desktopBrowser.tabStrip.mute"), (on) =>
          on.muted ? null : { _tag: "mute", tab: on.ref, muted: true },
        ),
    // As in Chrome, the other windows open are a submenu, after a new one, once there are any.
    elsewhere.length === 0
      ? toNewWindow
      : {
          kind: "submenu",
          label: t(
            many
              ? "desktopBrowser.tabStrip.toOtherWindowMany"
              : "desktopBrowser.tabStrip.toOtherWindow",
          ),
          entries: [
            { ...toNewWindow, label: t("desktopBrowser.newWindow") },
            separator,
            ...elsewhere
              .slice(0, LISTED)
              .map((window) =>
                doing(windowName(window, i18n), { _tag: "toWindow", tabs: refs, to: window.id }),
              ),
          ],
        },
    separator,
    // So are the window's other groups, after a new one.
    others.length === 0
      ? doing(
          t(many ? "desktopBrowser.tabGroups.addToNewMany" : "desktopBrowser.tabGroups.addToNew"),
          toGroup(null),
        )
      : {
          kind: "submenu",
          label: t(
            many
              ? "desktopBrowser.tabGroups.addToGroupMany"
              : "desktopBrowser.tabGroups.addToGroup",
          ),
          entries: [
            doing(t("desktopBrowser.tabGroups.newGroup"), toGroup(null)),
            separator,
            ...others.slice(0, LISTED).map((group): TabMenuItem => ({
              ...doing(
                group.title === ""
                  ? t("desktopBrowser.tabGroups.unnamed", {
                      color: t(`avatar.color.${group.color}`),
                    })
                  : group.title,
                toGroup(group.id),
              ),
              swatch: group.color,
            })),
          ],
        },
    ...(acting.every((on) => on.group === null)
      ? []
      : [
          each(t("desktopBrowser.tabGroups.remove"), (on) =>
            on.group === null ? null : { _tag: "ungroupTab", tab: on.ref },
          ),
        ]),
    separator,
    each(t(many ? "desktopBrowser.closeTabs" : "desktopBrowser.closeTab"), (on) => ({
      _tag: "close",
      tab: on.ref,
    })),
    many
      ? doing(
          t("desktopBrowser.tabStrip.closeOthers"),
          {
            _tag: "commands",
            commands: here.filter(closable).map((on) => ({ _tag: "close", tab: on.ref })),
          },
          here.some(closable),
        )
      : item(
          t("desktopBrowser.tabStrip.closeOthers"),
          { _tag: "closeOthers", tab: tab.ref },
          here.some(closable),
        ),
    item(
      t("desktopBrowser.tabStrip.closeAfter"),
      { _tag: "closeToRight", tab: last.ref },
      here.slice(after + 1).some(closable),
    ),
    separator,
    item(t(REOPEN[lastClosed ?? "tab"]), { _tag: "reopen" }, lastClosed !== null),
    // The window's page bookmarks the tabs selected, for a tab among several, else every tab.
    doing(
      t(many ? "desktopBrowser.library.selectedTabs.row" : "desktopBrowser.library.allTabs.row"),
      { _tag: "shortcut", shortcut: "bookmarkAllTabs" },
      (many ? acting : here).some((on) => isBookmarkUrl(on.url)),
    ),
  ];
};
