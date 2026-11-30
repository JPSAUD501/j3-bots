// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import { BotId, DeviceId, EntryId, Label } from "./base.ts";
import { EntryPreview } from "./entry.ts";
import { CommandError } from "./errors.ts";

// ---------------------------------------------------------------------------
// Telegram, a channel to the person's bots (decision 0133). The person makes
// one bot of their own in Telegram's BotFather, the hub, and links their
// Telegram account to J3 Bots through it. Each of their bots they choose then
// gets a Telegram bot of its own, which the hub creates for them, and the
// private chat with it is that bot's Telegram conversation: a second
// conversation with the bot, with its own history, which the apps show and
// never write in. Only the server talks to Telegram; these are its answers,
// in J3 Bots' words.
// ---------------------------------------------------------------------------

/** A Telegram username, without its `@`: 5 to 32 letters, digits and underscores. */
export const TelegramUsername = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_]{5,32}$/)).pipe(
  Schema.brand("TelegramUsername"),
);
export type TelegramUsername = typeof TelegramUsername.Type;

/**
 * How a Telegram bot of the person's is doing, as the server last found it:
 * - `active`: it works;
 * - `token-revoked`: Telegram no longer takes its token, as after it was
 *   revoked in BotFather;
 * - `conflict`: something else reads its updates too (another program with
 *   the same token, or a webhook);
 * - `unreachable`: Telegram did not answer the last times J3 Bots asked.
 */
export const TelegramAccountState = Schema.Literals([
  "active",
  "token-revoked",
  "conflict",
  "unreachable",
]);
export type TelegramAccountState = typeof TelegramAccountState.Type;

/**
 * The person's own bot that links their account and creates their bots'
 * Telegram bots. `canManageBots` is Telegram's Bot Management Mode, which
 * the server turns on itself once the hub's token is saved, and again
 * whenever it finds it off: false says it could not, and until the person
 * turns it on in BotFather, each bot's Telegram bot is one they make there
 * and paste the token of.
 */
export const TelegramHub = Schema.Struct({
  username: TelegramUsername,
  name: Label,
  canManageBots: Schema.Boolean,
  state: TelegramAccountState,
});
export type TelegramHub = typeof TelegramHub.Type;

/**
 * The person's Telegram account, linked through the hub. It speaks with the
 * operator's authority, so it is a device too (`deviceId`), which revoking
 * unlinks. A Mini App it opens acts for one bot alone (decision 0136).
 */
export const TelegramAccount = Schema.Struct({
  name: Label,
  username: Schema.NullOr(TelegramUsername),
  linkedAt: Schema.DateTimeUtc,
  deviceId: DeviceId,
});
export type TelegramAccount = typeof TelegramAccount.Type;

/**
 * A bot's Telegram bot. `blocked` says the person blocked it in Telegram,
 * which only they can undo there; `managed` says the hub created it, so it
 * can get a new token without the person pasting one.
 */
export const TelegramBot = Schema.Struct({
  botId: BotId,
  username: TelegramUsername,
  managed: Schema.Boolean,
  state: TelegramAccountState,
  blocked: Schema.Boolean,
});
export type TelegramBot = typeof TelegramBot.Type;

/**
 * Telegram as the server has it: the hub, the linked account, each bot's
 * Telegram bot, and the bot whose Telegram bot the hub is waiting to be
 * created (`creating`), until the person confirms it in Telegram or ten
 * minutes pass. `miniApps` says Telegram can open the bots' panels and apps
 * (decision 0136): the server has a public https address, or Tailscale serves
 * it. Without either a client says so where Telegram is set up.
 */
export const TelegramStatus = Schema.Struct({
  hub: Schema.NullOr(TelegramHub),
  account: Schema.NullOr(TelegramAccount),
  bots: Schema.Array(TelegramBot),
  creating: Schema.NullOr(BotId),
  miniApps: Schema.Boolean,
});
export type TelegramStatus = typeof TelegramStatus.Type;

/** The most of a bot's entries a `TelegramSummary` lists as `undelivered`. */
export const MAX_TELEGRAM_UNDELIVERED = 50;

/**
 * A bot's Telegram conversation as its roster row carries it, so the
 * conversation's header can say it is there and what it holds:
 * - `unread`: the bot wrote there after the person last read it, there or in
 *   an app;
 * - `waiting`: a card there waits for the person;
 * - `live`: the bot is answering there now;
 * - `undelivered`: the bot's entries there of which Telegram refused a part
 *   for good, newest first, at most `MAX_TELEGRAM_UNDELIVERED`: the history
 *   says so under each and offers to send it again (`telegram.retryDelivery`).
 *   What only failed for a while, as while Telegram did not answer, is sent
 *   again by itself.
 * `lastEntry` and `lastActivityAt` are the Telegram conversation's own, so the
 * row can show whichever conversation spoke last. The bot's `unread` stays
 * its app conversation's: Telegram told the person of its own messages.
 */
export const TelegramSummary = Schema.Struct({
  username: TelegramUsername,
  state: TelegramAccountState,
  blocked: Schema.Boolean,
  unread: Schema.Boolean,
  waiting: Schema.Boolean,
  live: Schema.Boolean,
  undelivered: Schema.Array(EntryId).check(Schema.isMaxLength(MAX_TELEGRAM_UNDELIVERED)),
  lastEntry: Schema.NullOr(EntryPreview),
  lastActivityAt: Schema.NullOr(Schema.DateTimeUtc),
});
export type TelegramSummary = typeof TelegramSummary.Type;

/** A token as the person pasted it from BotFather: the server checks it, and never shows it again. */
export const TelegramToken = Schema.Redacted(Schema.String.check(Schema.isMaxLength(200)));
export type TelegramToken = typeof TelegramToken.Type;

/**
 * Why Telegram refused a token: it is not one (`not-a-token`), Telegram does
 * not take it (`unauthorized`), Telegram did not answer (`unreachable`), it
 * is the hub's or another bot's already (`in-use`).
 */
export const TelegramTokenRefusal = Schema.Literals([
  "not-a-token",
  "unauthorized",
  "unreachable",
  "in-use",
]);
export type TelegramTokenRefusal = typeof TelegramTokenRefusal.Type;

/** What saving a pasted token did. */
export const TelegramTokenSaved = Schema.Union([
  Schema.TaggedStruct("saved", {}),
  Schema.TaggedStruct("refused", { reason: TelegramTokenRefusal }),
]);
export type TelegramTokenSaved = typeof TelegramTokenSaved.Type;

/**
 * A link that opens Telegram at a step only the person can take there:
 * linking their account (`telegram.startLink`) or confirming a bot the hub
 * creates (`telegram.addBot`). It works once, until `expiresAt`.
 */
export const TelegramLink = Schema.Struct({
  url: Schema.String,
  expiresAt: Schema.DateTimeUtc,
});
export type TelegramLink = typeof TelegramLink.Type;

/**
 * Settings → Telegram, and a bot's details. Each request is the person's
 * own, from a paired client. They are new in 0.20.0: a client calls them only
 * once a roster snapshot carries `telegram`. The requests that carry a token
 * have no command id: a token is never stored outside the channels' sealed
 * tokens, and saving the same one again changes nothing.
 */
export const TelegramRpcs = RpcGroup.make(
  /** Telegram as the server has it now, then each change. */
  Rpc.make("telegram.subscribe", { success: TelegramStatus, stream: true }),
  /**
   * Saves the hub's token, checked with Telegram first, replacing a hub there
   * was (and unlinking the account, which was linked through it), and turns
   * its Bot Management Mode on, as far as Telegram lets it. Fails with
   * `secrets-unavailable` while the secrets cannot be read, and
   * `secrets-damaged` while the channels' tokens cannot.
   */
  Rpc.make("telegram.setHub", {
    payload: { token: TelegramToken },
    success: TelegramTokenSaved,
    error: CommandError,
  }),
  /**
   * Turns Telegram off: forgets the hub, the linked account and every bot's
   * Telegram bot. The hub revokes the tokens of the Telegram bots it made,
   * and the server forgets the others'. The Telegram bots stay in Telegram,
   * where the person deletes them in BotFather; their Telegram conversations
   * stay in J3 Bots.
   */
  Rpc.make("telegram.disconnect", { error: CommandError }),
  /**
   * A link that opens the hub's chat with a one-time code, which links the
   * Telegram account that sends it. `Conflict("telegram-not-set-up")`
   * without a hub.
   */
  Rpc.make("telegram.startLink", { success: TelegramLink, error: CommandError }),
  /** Unlinks the account, revoking its device. Telegram stops delivering to every bot. */
  Rpc.make("telegram.unlink", { error: CommandError }),
  /**
   * A link that opens Telegram's own window for creating the bot's Telegram
   * bot, managed by the hub, with its name and a username suggested. The
   * person confirms it there, and the server takes it from the hub.
   * `Conflict("telegram-not-linked")` before the account is linked, and
   * `Conflict("telegram-unmanaged")` while the hub cannot manage bots.
   */
  Rpc.make("telegram.addBot", {
    payload: { botId: BotId },
    success: TelegramLink,
    error: CommandError,
  }),
  /** Saves the token of a Telegram bot the person made themselves, for the bot. */
  Rpc.make("telegram.setBotToken", {
    payload: { botId: BotId, token: TelegramToken },
    success: TelegramTokenSaved,
    error: CommandError,
  }),
  /**
   * Asks the hub for a new token for the bot's Telegram bot, which it
   * created, as after the old one was revoked. `Conflict("telegram-unmanaged")`
   * for one the person made themselves, whose new token they paste.
   */
  Rpc.make("telegram.reconnectBot", { payload: { botId: BotId }, error: CommandError }),
  /**
   * Forgets the bot's Telegram bot and deletes its token. Its Telegram
   * conversation stays.
   */
  Rpc.make("telegram.removeBot", { payload: { botId: BotId }, error: CommandError }),
  /**
   * Sends again the parts of a bot's entry in its Telegram conversation that
   * Telegram refused (`TelegramSummary.undelivered`), once its outbox comes
   * to it: the entry leaves `undelivered`, and is back if Telegram refuses
   * it again. Nothing is written into the conversation: the bot's own words
   * go again. Asking for one that is not undelivered changes nothing.
   */
  Rpc.make("telegram.retryDelivery", {
    payload: { botId: BotId, entryId: EntryId },
    error: CommandError,
  }),
);
