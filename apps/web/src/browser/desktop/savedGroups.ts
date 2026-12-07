// SPDX-License-Identifier: AGPL-3.0-or-later
import type { TabGroupsClient } from "@j3-bots/client-runtime";
import { useReadable } from "@j3-bots/client-runtime/react";
import {
  BookmarkUrl,
  MAX_BOOKMARK_TITLE_LENGTH,
  MAX_SAVED_GROUP_TABS,
  type NewSavedTabGroup,
  type SavedTab,
  type SavedTabGroup,
} from "@j3-bots/contracts";
import type {
  DesktopBrowserCommand,
  DesktopBrowserTab,
  DesktopTabGroup,
} from "@j3-bots/desktop-bridge";
import * as Schema from "effect/Schema";
import { useEffect, useEffectEvent, useMemo } from "react";

// The person's saved tab groups (decision 0174), which the server keeps: a
// group saved from its editor shows on the bookmarks bar, opens again from
// there after it was closed, and, while it is open, the window it is in keeps
// the saved copy in step with it.

const isBookmarkUrl = Schema.is(BookmarkUrl);

/** How long a saved group's open copy stays as it is before the saved one follows it. */
const IN_STEP_AFTER_MS = 1000;

/** The saved groups, with the client that changes them, once the server sent them. */
export interface DesktopSavedGroups {
  readonly groups: ReadonlyArray<SavedTabGroup>;
  readonly client: TabGroupsClient;
}

/** The saved groups, or `null` from a server that keeps none, or until it sent them. */
export function useSavedGroups(client: TabGroupsClient): DesktopSavedGroups | null {
  const supported = useReadable(client.supported);
  const state = useReadable(client.state);
  return useMemo(
    () => (supported && state._tag === "ready" ? { groups: state.value.groups, client } : null),
    [supported, state, client],
  );
}

/** The pages of `tabs` a saved group keeps: a shared tab's web page, as a bookmark keeps one. */
const pagesOf = (tabs: ReadonlyArray<DesktopBrowserTab>): ReadonlyArray<SavedTab> =>
  tabs
    .flatMap((tab) => {
      // A page that failed is kept by the address it failed at.
      const url = tab.url !== "" ? tab.url : (tab.failed?.url ?? "");
      if (tab.private || !isBookmarkUrl(url)) return [];
      return [{ title: tab.title.trim().slice(0, MAX_BOOKMARK_TITLE_LENGTH), url }];
    })
    .slice(0, MAX_SAVED_GROUP_TABS);

/** `group` as it would be saved now, of `tabs`, its window's; `null` with no page to keep. */
const groupToSave = (
  group: DesktopTabGroup,
  tabs: ReadonlyArray<DesktopBrowserTab>,
): NewSavedTabGroup | null => {
  const pages = pagesOf(tabs.filter((tab) => tab.group === group.id));
  return pages.length === 0 ? null : { title: group.title.trim(), color: group.color, tabs: pages };
};

/** Whether the saved group `saved` is already what `now` would save. */
const inStep = (now: NewSavedTabGroup, saved: SavedTabGroup) =>
  now.title === saved.title &&
  now.color === saved.color &&
  now.tabs.length === saved.tabs.length &&
  now.tabs.every(
    (tab, index) => tab.url === saved.tabs[index]?.url && tab.title === saved.tabs[index]?.title,
  );

/**
 * The saved groups of `groups` whose copy is behind them, with what each is
 * now. A group with a page on its way is left until it arrives: it is not
 * known yet, and would be kept as none.
 */
const groupsBehind = (
  saved: ReadonlyArray<SavedTabGroup>,
  groups: ReadonlyArray<DesktopTabGroup>,
  tabs: ReadonlyArray<DesktopBrowserTab>,
) =>
  groups.flatMap((group) => {
    const kept = group.saved === null ? undefined : saved.find((each) => each.id === group.saved);
    const own = tabs.filter((tab) => tab.group === group.id);
    if (kept === undefined || own.some((tab) => tab.loading || tab.pending !== null)) return [];
    const now = groupToSave(group, tabs);
    return now === null || inStep(now, kept) ? [] : [{ id: kept.id, now }];
  });

/**
 * Keeps each saved group open in this window as it is: once its tabs have
 * settled and stayed so a moment, the saved copy becomes its name, color and
 * pages. A group whose tabs all closed is gone, and its saved copy keeps
 * what it was last; one whose saved copy was deleted elsewhere is left
 * alone, and shows as not saved.
 */
export function useSavedGroupsInStep(
  groups: ReadonlyArray<DesktopTabGroup>,
  tabs: ReadonlyArray<DesktopBrowserTab>,
  saved: DesktopSavedGroups | null,
) {
  const behind = useMemo(
    () => (saved === null ? [] : groupsBehind(saved.groups, groups, tabs)),
    [saved, groups, tabs],
  );
  // The wait starts again only when what differs changes, not on every change of the state.
  const key = JSON.stringify(behind);
  const bringInStep = useEffectEvent(() => {
    for (const { id, now } of behind) void saved?.client.update(id, now);
  });
  useEffect(() => {
    if (key === "[]") return;
    const timer = window.setTimeout(bringInStep, IN_STEP_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [key]);
}

/**
 * The editor's switch for `group`: whether it is saved, whether it can be,
 * and what turning it on or off does, which answers whether it went through.
 */
export interface GroupSaving {
  readonly saved: boolean;
  readonly canSave: boolean;
  readonly toggle: () => Promise<boolean>;
}

/** The switch for `group` of this window, whose `tabs` it holds, or `null` with no saved groups. */
export const groupSaving = (
  group: DesktopTabGroup,
  tabs: ReadonlyArray<DesktopBrowserTab>,
  saved: DesktopSavedGroups | null,
  command: (command: DesktopBrowserCommand) => void,
): GroupSaving | null => {
  if (saved === null) return null;
  const kept =
    group.saved === null ? undefined : saved.groups.find((each) => each.id === group.saved);
  const now = groupToSave(group, tabs);
  return {
    saved: kept !== undefined,
    canSave: kept !== undefined || now !== null,
    toggle: async () => {
      if (kept !== undefined) {
        const removed = await saved.client.remove(kept.id);
        if (removed._tag === "failed") return false;
        command({ _tag: "linkGroup", group: group.id, saved: null });
        return true;
      }
      if (now === null) return false;
      const made = await saved.client.save(now);
      if (made._tag === "failed") return false;
      command({ _tag: "linkGroup", group: group.id, saved: made.value.id });
      return true;
    },
  };
};
