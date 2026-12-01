// SPDX-License-Identifier: AGPL-3.0-or-later
import type { EntryTarget } from "@j3-bots/contracts";

/**
 * A conversation's or room's key: the same for the same target, and never the
 * same for two. What a client keeps per conversation (drafts, what is in
 * view, a notification) is keyed by it.
 */
export const targetKey = (target: EntryTarget) => {
  switch (target._tag) {
    case "conversation":
      return `conversation:${target.botId}`;
    case "room":
      return `room:${target.roomId}`;
    case "telegram":
      return `telegram:${target.botId}`;
  }
};
