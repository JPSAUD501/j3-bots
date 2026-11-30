// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Which state a bot's avatar shows, from what the client knows of the bot:
 * its state on the server, what it said that the operator has not read, and
 * whether the client still hears the server. The avatar's model, the pose
 * each state holds and how it moves, is `avatarMotion.ts`
 * (`@j3-bots/design-tokens`).
 */
import type { BotState, EntryPreview, Notification } from "@j3-bots/contracts";
import type { AvatarState } from "@j3-bots/design-tokens";
import * as DateTime from "effect/DateTime";

/** What the avatar shows besides the bot's own state. */
export interface AvatarContext {
  /** The bot said something the operator has not read. */
  readonly unread: boolean;
  /** A message of the bot's is arriving in front of the operator (`speakingUntil`). */
  readonly speaking: boolean;
  /** This client cannot see the bot's state: it is not connected to the server. */
  readonly offline: boolean;
}

export interface AvatarMood {
  readonly state: AvatarState;
  /**
   * The server reports the turn as possibly stuck: the avatar holds still,
   * without its signal, so stuck never looks busy.
   */
  readonly stalled: boolean;
}

/**
 * The avatar state for a bot. What concerns the operator comes first: a bot
 * that is blocked or waits on them shows it even while it speaks. A turn
 * under way shows it is under way; an idle bot with something unread shows
 * that. A client that has lost the server shows every bot asleep, since what
 * it last heard may no longer be true.
 */
export function avatarMood(state: BotState, context: AvatarContext): AvatarMood {
  if (context.offline) return { state: "offline", stalled: false };
  switch (state._tag) {
    case "blocked":
    case "waiting":
      return { state: state._tag, stalled: false };
    case "thinking":
    case "working":
      return { state: context.speaking ? "speaking" : state._tag, stalled: state.stalled };
    case "idle":
      if (context.speaking) return { state: "speaking", stalled: false };
      return { state: context.unread ? "unread" : "idle", stalled: false };
  }
}

/**
 * How a bot shows, still, in a notification about one of its entries: what
 * the notification means to the operator. A card waits on them, whatever
 * state the roster has heard so far. A blocked bot shows it is blocked, and
 * one waiting on another card shows that. Anything else is something the
 * operator has not read, so the bot shows it even while its turn goes on: a
 * reply's notification usually arrives before the roster hears the turn ended.
 */
export function notificationState(
  notification: Pick<Notification, "kind">,
  state: BotState,
): AvatarState {
  if (state._tag === "blocked" || state._tag === "waiting") return state._tag;
  switch (notification.kind) {
    case "question":
    case "approval":
    case "secret-request":
    case "browser-help":
    case "connector":
      return "waiting";
    case "message":
      return "unread";
  }
}

/** How long a bot speaks after a message arrives, in ms: about as long as the conversation takes to bring its words in. */
const speakingTime = (length: number): number => Math.min(2800, Math.max(900, 600 + length * 18));

/**
 * Until when, in epoch ms, `botId` speaks after `lastEntry` arrives: a
 * message of its own, until its words are in. Null when its last entry is
 * not one.
 */
export function speakingUntil(lastEntry: EntryPreview | null, botId: string): number | null {
  if (lastEntry === null || lastEntry.kind !== "message") return null;
  if (lastEntry.author._tag !== "bot" || lastEntry.author.botId !== botId) return null;
  return DateTime.toEpochMillis(lastEntry.createdAt) + speakingTime(lastEntry.text.length);
}
