// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * A new bot's first message, as its conversation waits for it: the bot speaks
 * first, and until its first message lands the operator's composer takes
 * nothing, so what they write does not cross the bot's introduction.
 */
import type { Bot, EngineStatus } from "@j3-bots/contracts";
import type { ConversationItem } from "../stores/Conversations.ts";
import { openingHeld } from "./engine.ts";

/**
 * How long the composer waits for a first message at most, in ms: as long as
 * a turn goes quiet before it shows as stalled ("No activity for a while").
 * Past it the composer takes messages again, whatever the bot does.
 */
export const FIRST_MESSAGE_WAIT_MS = 10 * 60_000;

/**
 * Whether `bot` is writing the first message of its conversation, which the
 * conversation waits for: its opening is still to come or under way and
 * nothing holds it back (`openingHeld`), its turn has not failed, and the
 * conversation holds nothing yet but the work of a turn still running. A
 * message, a card or a notice in it, a fold of a turn that ended, or a message
 * of the operator's written while the opening was held: it is not waiting any
 * more.
 */
export function writingFirstMessage(
  bot: Bot,
  items: ReadonlyArray<ConversationItem>,
  engine: EngineStatus | null,
): boolean {
  if (!bot.opening || bot.state._tag === "blocked" || openingHeld(bot, engine) !== null) {
    return false;
  }
  return items.every((item) => item._tag === "work-fold" && item.status._tag === "running");
}
