// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * A new bot's first message, as its conversation waits for it: the bot speaks
 * first, and while it writes its first message the operator's composer takes
 * nothing, so what they write does not cross the bot's introduction.
 */
import type { Bot } from "@j3-bots/contracts";
import type { ConversationItem } from "../stores/Conversations.ts";

/**
 * How long the composer waits for a first message at most, in ms: as long as
 * a turn goes quiet before it shows as stalled ("No activity for a while").
 * Past it the composer takes messages again, whatever the bot does.
 */
export const FIRST_MESSAGE_WAIT_MS = 10 * 60_000;

/**
 * Whether `bot` is writing the first message of its conversation, which the
 * conversation waits for: its opening has started (`Bot.openingStarted`), its
 * turn runs, and the conversation holds nothing yet but that turn's work. An
 * opening still waiting, for its provider, a usage limit or the bot that made
 * it, is not being written; nor is one whose turn failed or ended, or one in a
 * conversation where a message, a card or a notice has landed.
 */
export function writingFirstMessage(bot: Bot, items: ReadonlyArray<ConversationItem>): boolean {
  if (!bot.openingStarted || (bot.state._tag !== "thinking" && bot.state._tag !== "working")) {
    return false;
  }
  return items.every((item) => item._tag === "work-fold" && item.status._tag === "running");
}
