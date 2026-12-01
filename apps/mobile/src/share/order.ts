// SPDX-License-Identifier: AGPL-3.0-or-later
import { isHidden } from "@j3-bots/client-runtime";
import { type BotItem, orderRoster } from "@j3-bots/client-runtime/presentation";
import type { RosterItem } from "@j3-bots/contracts";

/**
 * The bots a share can go to, in the order the share sheet and Direct Share
 * offer them: the one last shared to first, then the roster's order, which
 * puts pinned bots first. Bots and rooms behind the scenes are not offered.
 */
export const shareBots = (
  items: ReadonlyArray<RosterItem>,
  lastSharedTo: string | null,
): ReadonlyArray<BotItem> => {
  const bots = orderRoster(items).filter(
    (item): item is BotItem => item._tag === "bot" && !isHidden(item),
  );
  const last = bots.find((item) => item.bot.id === lastSharedTo);
  return last === undefined ? bots : [last, ...bots.filter((item) => item !== last)];
};

/**
 * The ids of every shortcut that may stay on the phone: each bot's and each
 * room's the person has, hidden or not, as Direct Share and the phone's link
 * name them (`bot:<id>`, `room:<id>`; phone-link's `Target.key`). Android
 * keeps a conversation's shortcut for its notifications; one of a bot or a
 * room no longer here goes.
 */
export const keptShortcuts = (items: ReadonlyArray<RosterItem>): ReadonlyArray<string> =>
  items.map((item) => (item._tag === "bot" ? `bot:${item.bot.id}` : `room:${item.room.id}`));
