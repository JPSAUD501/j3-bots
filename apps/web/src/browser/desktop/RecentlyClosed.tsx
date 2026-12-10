// SPDX-License-Identifier: AGPL-3.0-or-later
import { siteOf } from "@j3-bots/client-runtime/presentation";
import type { BrowserInternalPage, DesktopClosed, DesktopClosedTab } from "@j3-bots/desktop-bridge";
import { AppWindowIcon } from "lucide-react";
import { useI18n } from "../../app/context";
import { Icon } from "../../components/ui/icon";
import { TabTile } from "./TabTile";
import { groupTint, useGroupName } from "./TabGroups";

// What was closed and can be opened again, as the browser's menu and the tab
// search list it, as Chrome's recently closed: a tab by its page, a group by
// its name and color, a window by how many tabs it holds.

/** How many things closed the browser's menu lists, as Chrome's History menu. */
export const CLOSED_LISTED = 8;

/** What a closed tab is called: its page's title, the app's page it showed, or its site. */
const closedTabName = (
  tab: DesktopClosedTab,
  named: (page: BrowserInternalPage | null) => string,
) => {
  if (tab.internal !== null) return named(tab.internal);
  return tab.title.trim() !== "" ? tab.title : siteOf(tab.url) || tab.url || named(null);
};

/** The words that find `entry`: each of its tabs' titles and addresses, and a group's name. */
export const closedText = (entry: DesktopClosed) =>
  [
    ...(entry._tag === "tab" ? [entry.tab] : entry.tabs).flatMap((tab) => [tab.title, tab.url]),
    entry._tag === "group" ? entry.title : "",
  ].join(" ");

/** A row's mark, name and, for a group or a window, how many tabs it opens. */
export function ClosedRow({
  entry,
  named,
}: {
  readonly entry: DesktopClosed;
  readonly named: (page: BrowserInternalPage | null) => string;
}) {
  const { t, plural } = useI18n();
  const groupName = useGroupName();
  const count = (tabs: ReadonlyArray<DesktopClosedTab>) => (
    <span className="ms-auto shrink-0 ps-3 text-xs text-muted-foreground">
      {plural("desktopBrowser.closed.count", tabs.length)}
    </span>
  );
  switch (entry._tag) {
    case "tab": {
      const name = closedTabName(entry.tab, named);
      return (
        <span className="flex min-w-0 flex-1 items-center gap-2.5">
          <TabTile
            url={entry.tab.url}
            title={name}
            icon={entry.tab.icon}
            internal={entry.tab.internal}
          />
          <span className="truncate">{name}</span>
        </span>
      );
    }
    case "group":
      return (
        <span className="flex min-w-0 flex-1 items-center gap-2.5">
          <span
            aria-hidden
            style={groupTint(entry)}
            className="size-5 shrink-0 rounded-md bg-(--group-soft) p-1.5"
          >
            <span className="block size-full rounded-full bg-(--group)" />
          </span>
          <span className="truncate">{groupName(entry)}</span>
          {count(entry.tabs)}
        </span>
      );
    case "window":
      return (
        <span className="flex min-w-0 flex-1 items-center gap-2.5">
          <span className="flex size-5 shrink-0 items-center justify-center text-muted-foreground">
            <Icon icon={AppWindowIcon} size="sm" />
          </span>
          <span className="truncate">{t("desktopBrowser.closed.window")}</span>
          {count(entry.tabs)}
        </span>
      );
  }
}
