// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type BotBrowsing,
  botBrowsing,
  type ViewerTab,
} from "@j3-bots/client-runtime/presentation";
import type { BotId } from "@j3-bots/contracts";

/**
 * Where the roster's globe opens the live view: at the tab a bot is on, or,
 * with no bot on a tab, from a bot on its front tab, where the person starts
 * a tab of their own.
 */
export type GlobeOpens =
  | ({ readonly _tag: "tab" } & BotBrowsing)
  | { readonly _tag: "front"; readonly botId: BotId };

/** How much a bot on a tab needs the person: one that waits, then one that acts. */
const needOf = ({ botId, tab }: BotBrowsing) =>
  tab.holder._tag === "you" ? 0 : tab.acting === botId ? 1 : 2;
const byNeed = (a: BotBrowsing, b: BotBrowsing) => needOf(a) - needOf(b);

/**
 * Where the globe opens, or null when it does not show: the selected bot's
 * tab when it browses, else the tab of the bot that most needs the person.
 * With no bot on a tab, a server that shares its tabs opens the live view
 * from the selected bot, else the first in `bots`' order; one from before,
 * which gives the person no tab of their own, shows no globe.
 */
export const globeOpens = (input: {
  /** Every bot, in the roster's order. */
  readonly bots: ReadonlyArray<BotId>;
  readonly selected: BotId | null;
  /** The live view's tabs, null while they load. */
  readonly tabs: ReadonlyArray<ViewerTab> | null;
  readonly shared: boolean;
}): GlobeOpens | null => {
  const { bots, selected, tabs, shared } = input;
  const on = tabs === null ? [] : bots.flatMap((id) => botBrowsing(tabs, id) ?? []);
  const first = on.find(({ botId }) => botId === selected) ?? on.toSorted(byNeed)[0];
  if (first !== undefined) return { _tag: "tab", ...first };
  const host = selected ?? bots[0];
  return shared && host !== undefined ? { _tag: "front", botId: host } : null;
};
