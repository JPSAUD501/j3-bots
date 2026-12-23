// SPDX-License-Identifier: AGPL-3.0-or-later
import type {
  BotId,
  EntryPreview,
  RosterItem,
  TelegramBot,
  TelegramStatus,
  TelegramSummary,
  TelegramUsername,
} from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";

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

/**
 * Settings → Telegram's setup, one step at a time, while it is not done:
 * - `create`: making the hub in BotFather;
 * - `paste`: pasting its token, which the server checks and turns the hub's
 *   Bot Management Mode on with;
 * - `link`: linking the person's account through the hub.
 */
export type TelegramSetupStep = "create" | "paste" | "link";

export const TELEGRAM_SETUP_STEPS: ReadonlyArray<TelegramSetupStep> = ["create", "paste", "link"];

/** BotFather's chat, where the person makes their hub. */
export const BOTFATHER_URL = "https://t.me/BotFather";

/** The name suggested for the hub in BotFather. */
export const HUB_NAME = "J3 Bots";

const USERNAME_LETTERS = "abcdefghijklmnopqrstuvwxyz0123456789";

/**
 * A username suggested for the hub. BotFather takes one no other bot has,
 * ending in `bot`, so its middle is six letters and digits drawn from
 * `draw`, which answers in [0, 1): likely free, and short to type on a phone.
 */
export const suggestHubUsername = (draw: () => number = Math.random): string => {
  let middle = "";
  for (let i = 0; i < 6; i++) {
    middle += USERNAME_LETTERS[Math.floor(draw() * USERNAME_LETTERS.length)] ?? "0";
  }
  return `j3_${middle}_bot`;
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
 * The time a roster row shows: when what it previews was written, which a
 * failure or a routine's run may be after the last message that places the
 * row (`lastActivityAt`). That one shows when it is later, as when a run asks
 * for a yes on a card written at its start, or when there is nothing to
 * preview yet; null with neither.
 */
export const rosterTime = (item: RosterItem): DateTime.Utc | null => {
  const previewed = item._tag === "bot" ? rosterPreview(item)?.entry : item.lastEntry;
  const written = previewed?.createdAt ?? null;
  if (written === null || item.lastActivityAt === null) return written ?? item.lastActivityAt;
  return DateTime.max(written, item.lastActivityAt);
};
