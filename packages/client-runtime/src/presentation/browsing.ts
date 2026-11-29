// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Bot, BotId, BotState, BrowserTabRef } from "@j3-bots/contracts";
import { botsTab, type ViewerTab } from "./browserTabs.ts";

/** A bot on a tab: what its conversation's bar and its card say of its browser. */
export interface BotBrowsing {
  readonly botId: BotId;
  /** The tab it is on now (`botsTab`). */
  readonly tab: ViewerTab;
  /** Every tab it is on, the one it is on now first. */
  readonly tabs: ReadonlyArray<ViewerTab>;
}

/**
 * Whether the bot's turn is under way: it thinks, works, or waits on an
 * approval the turn holds for. A bot that asked a question between turns,
 * or is free, has no turn.
 */
export const turnUnderWay = (state: BotState): boolean => {
  switch (state._tag) {
    case "thinking":
    case "working":
      return true;
    case "waiting":
      return state.since !== null;
    case "idle":
    case "blocked":
      return false;
  }
};

/** The tabs `botId` is on, the one it is on now first; null while it is on none. */
export function botBrowsing(tabs: ReadonlyArray<ViewerTab>, botId: BotId): BotBrowsing | null {
  const tab = botsTab(tabs, botId);
  if (tab === null) return null;
  const others = tabs.filter(
    (each) => each.ref !== tab.ref && (each.acting === botId || each.onIt.includes(botId)),
  );
  return { botId, tab, tabs: [tab, ...others] };
}

/** Whether the person sees the tab a bot is on already. */
export type TabInView = (botId: BotId, tab: BrowserTabRef) => boolean;

/**
 * The bots a conversation's bar names, in the order given: each of `bots`
 * on a tab while its turn is under way, but one the person watches already,
 * with one of its tabs in view (`inView`): a viewer shows the bot's front
 * tab and follows it, which need not be the tab the bar would name.
 */
export function browsingBots(
  bots: ReadonlyArray<Bot>,
  tabs: ReadonlyArray<ViewerTab>,
  inView: TabInView,
): ReadonlyArray<BotBrowsing> {
  return bots.flatMap((bot) => {
    if (!turnUnderWay(bot.state)) return [];
    const browsing = botBrowsing(tabs, bot.id);
    return browsing === null || browsing.tabs.some((tab) => inView(bot.id, tab.ref))
      ? []
      : [browsing];
  });
}

/** The tabs of every bot the bar names, each once, in the bar's order. */
export function browsingTabs(browsing: ReadonlyArray<BotBrowsing>): ReadonlyArray<ViewerTab> {
  const seen = new Set<BrowserTabRef>();
  return browsing.flatMap(({ tabs }) =>
    tabs.filter((tab) => {
      if (seen.has(tab.ref)) return false;
      seen.add(tab.ref);
      return true;
    }),
  );
}
