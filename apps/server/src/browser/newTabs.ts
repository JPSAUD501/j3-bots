// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BotId, BrowserTabRef } from "@j3-bots/contracts";

// The tabs that pages opened and bots are yet to be told of. An answer to a
// bot is where it is told: nothing else takes a tab from here but its close,
// so a call that ends with no answer, as one cut off, leaves it for the next.

/** The tab `tab`, which the page of `from` opened. */
export interface NewTab {
  readonly tab: BrowserTabRef;
  readonly from: BrowserTabRef;
}

export interface NewTabs {
  /** A page opened a tab, which `bots` are to be told of. */
  readonly opened: (opened: NewTab, bots: Iterable<BotId>) => void;
  /** The tab closed: no bot is told of it from now on. */
  readonly closed: (tab: BrowserTabRef) => void;
  /** `tab`, while `bot` is yet to be told of it. */
  readonly untold: (bot: BotId, tab: BrowserTabRef) => NewTab | undefined;
  /**
   * An answer to `bot` is made now: the tabs it is to tell of, in the order
   * they opened, all told from here. `itself` is one the answer names already.
   */
  readonly tell: (bot: BotId, itself: BrowserTabRef | undefined) => ReadonlyArray<NewTab>;
  /** `bot` uses the browser no more. */
  readonly left: (bot: BotId) => void;
}

export const makeNewTabs = (): NewTabs => {
  const untold = new Map<BotId, Map<BrowserTabRef, NewTab>>();
  return {
    opened: (opened, bots) => {
      for (const bot of bots) {
        const its = untold.get(bot) ?? new Map<BrowserTabRef, NewTab>();
        untold.set(bot, its.set(opened.tab, opened));
      }
    },
    closed: (tab) => {
      for (const its of untold.values()) its.delete(tab);
    },
    untold: (bot, tab) => untold.get(bot)?.get(tab),
    tell: (bot, itself) => {
      const its = [...(untold.get(bot)?.values() ?? [])];
      untold.delete(bot);
      return its.filter(({ tab }) => tab !== itself);
    },
    left: (bot) => {
      untold.delete(bot);
    },
  };
};
