// SPDX-License-Identifier: AGPL-3.0-or-later
import type {
  BotId,
  EntryPreview,
  MessageQuote,
  RosterItem,
  TelegramBot,
  TelegramStatus,
  TelegramSummary,
  TelegramUsername,
} from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";
import { type QuotableMessage, replyTo } from "./quotes.ts";

// A bot's Telegram conversation as the apps show it (decision 0133): the
// button in its conversation's header, the section in its details, and which
// conversation its roster row speaks of. The apps only read it.

/**
 * What the button in a bot's conversation header says of its Telegram
 * conversation, most pressing first:
 * - `stopped`: nothing reaches it, as after its token was revoked or the
 *   person blocked it;
 * - `waiting`: a card there waits for the person, which they can answer here;
 * - `live`: the bot is answering there now;
 * - `unread`: the bot wrote there after the person last read it;
 * - `quiet`: nothing new.
 */
export type TelegramButton = "stopped" | "waiting" | "live" | "unread" | "quiet";

export const telegramButton = (summary: TelegramSummary): TelegramButton => {
  if (summary.blocked || summary.state !== "active") return "stopped";
  if (summary.waiting) return "waiting";
  if (summary.live) return "live";
  if (summary.unread) return "unread";
  return "quiet";
};

/**
 * Where a bot stands with Telegram, as its details show it, so the person
 * always has the one step that moves it on:
 * - `not-set-up`: Telegram has no hub (Settings → Telegram);
 * - `not-linked`: the person's account is not linked yet;
 * - `not-on`: the bot has no Telegram bot; `managed` says the hub creates
 *   one, otherwise the person pastes a token of one they made;
 * - `creating`: the hub waits for the person to confirm it in Telegram;
 * - `on`: it has one, doing as `bot.state` and `bot.blocked` say.
 */
export type TelegramPlace =
  | { readonly _tag: "not-set-up" }
  | { readonly _tag: "not-linked" }
  | { readonly _tag: "not-on"; readonly managed: boolean }
  | { readonly _tag: "creating" }
  | { readonly _tag: "on"; readonly bot: TelegramBot };

export const telegramPlace = (status: TelegramStatus, botId: BotId): TelegramPlace => {
  const bot = status.bots.find((each) => each.botId === botId);
  // A bot that has one keeps it, whatever happened to the hub or the account.
  if (bot !== undefined) return { _tag: "on", bot };
  if (status.hub === null) return { _tag: "not-set-up" };
  if (status.account === null) return { _tag: "not-linked" };
  if (status.creating === botId) return { _tag: "creating" };
  return { _tag: "not-on", managed: status.hub.canManageBots };
};

/** The chat with a Telegram bot, as a link Telegram's app, or a browser, opens. */
export const telegramChatUrl = (username: TelegramUsername): string =>
  `https://t.me/${encodeURIComponent(username)}`;

/**
 * What a bot's roster row previews: the last entry of whichever of its two
 * conversations spoke last, and whether that was Telegram. A bot is one row,
 * wherever it talks.
 */
export const rosterPreview = (
  item: Extract<RosterItem, { readonly _tag: "bot" }>,
): { readonly entry: EntryPreview; readonly telegram: boolean } | null => {
  const app = item.lastEntry;
  const telegram = item.telegram?.lastEntry ?? null;
  if (telegram === null) return app === null ? null : { entry: app, telegram: false };
  if (app === null || DateTime.isGreaterThan(telegram.createdAt, app.createdAt)) {
    return { entry: telegram, telegram: true };
  }
  return { entry: app, telegram: false };
};

/**
 * "Reply in app" on a message of a bot's Telegram conversation: a reply to it
 * in the bot's conversation in the apps, marked as brought over from Telegram
 * (decision 0135), where the person goes on with what was said there.
 */
export const replyInApp = (message: QuotableMessage): MessageQuote => ({
  ...replyTo(message),
  channel: "telegram",
});
