// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Bot, Room } from "@j3-bots/contracts";
import { type IntentResult, refusedWith } from "../intents/Actions.ts";

/**
 * What the bot's Stop offers: `force` while its AI ignores a Stop
 * (`Bot.forceStop`), which a Force stop ends; `offered` while a turn runs, it
 * is at a request on a person's screen, or background work holds a change of
 * its settings, which stopping applies; `stopping`, with nothing to press,
 * from the Stop until that has ended.
 */
export type BotStop = "hidden" | "offered" | "stopping" | "force";

export const botStop = (bot: Bot): BotStop => {
  if (bot.forceStop) return "force";
  const { state, onScreen, settingsHeld } = bot;
  const works = state._tag === "thinking" || state._tag === "working" || onScreen || settingsHeld;
  if (!works) return "hidden";
  return bot.stopping ? "stopping" : "offered";
};

/**
 * What a room's header offers: Stop, `stopping` while the server ends the
 * room's work, which then offers nothing to press, or `force` while a
 * member's AI ignores the Stop (`Room.forceStop`).
 */
export type RoomStop = "hidden" | "offered" | "stopping" | "force";

/**
 * The room's Stop follows the work the server counts for it (`Room.work`):
 * its members' turns for it, the wakes and dispatches waiting for it, and the
 * work its turns left running in the background. An archived room has
 * nothing to stop: archiving stopped it.
 */
export const roomStop = (room: Room): RoomStop => {
  if (room.status === "archived") return "hidden";
  if (room.forceStop) return "force";
  switch (room.work) {
    case "none":
      return "hidden";
    case "running":
      return "offered";
    case "stopping":
      return "stopping";
  }
};

/**
 * Whether a room's Stop that did not take effect is said. A room archived
 * meanwhile shows so, and its archiving stopped its work.
 */
export const roomStopFailed = (result: IntentResult): boolean =>
  result._tag === "failed" && !refusedWith(result, "room-archived");
