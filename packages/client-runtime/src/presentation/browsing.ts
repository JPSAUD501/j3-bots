// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BotId } from "@j3-bots/contracts";
import { botsTab, type ViewerTab } from "./browserTabs.ts";

/** A bot on a tab: what its card and the browser's entry say of its browser. */
export interface BotBrowsing {
  readonly botId: BotId;
  /** The tab it is on now (`botsTab`). */
  readonly tab: ViewerTab;
  /** Every tab it is on, the one it is on now first. */
  readonly tabs: ReadonlyArray<ViewerTab>;
}

/** The tabs `botId` is on, the one it is on now first; null while it is on none. */
export function botBrowsing(tabs: ReadonlyArray<ViewerTab>, botId: BotId): BotBrowsing | null {
  const tab = botsTab(tabs, botId);
  if (tab === null) return null;
  const others = tabs.filter(
    (each) => each.ref !== tab.ref && (each.acting === botId || each.onIt.includes(botId)),
  );
  return { botId, tab, tabs: [tab, ...others] };
}
