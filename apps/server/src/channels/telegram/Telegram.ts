// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  ALLOWED_UPDATES,
  type BotFullInfo,
  type BotToken,
  type FileOf,
  MAX_BOT_NAME_LENGTH,
  MAX_DOWNLOAD_BYTES,
  MAX_SHORT_DESCRIPTION_LENGTH,
  PROFILE_PHOTO_SIZE,
  type Message,
  type OutgoingFile,
  type TelegramApiFailed,
  TELEGRAM_WEB_APP_KEYS,
  TelegramBotApi,
  type Update as TelegramUpdate,
  Update,
  UpdateId,
  type User,
  fromTelegram,
  isTransient,
  parseBotToken,
  reactionEmoji,
  verifyWebAppInit,
} from "@j3-bots/channel-telegram";
import {
  type AttachmentId,
  type BotId,
  CommandId,
  Conflict,
  type DeviceId,
  type Entry,
  EntryId,
  type EntryTarget,
  Label,
  MAX_MESSAGE_LENGTH,
  MINI_APP_PAGE,
  type MiniAppPlace,
  NotAuthenticated,
  NotFound,
  miniAppQuery,
  type QuoteRequest,
  ReactionEmoji,
  type Sequence,
  type ServerOrigin,
  type TelegramAccountState,
  type TelegramLink,
  type TelegramStatus,
  type TelegramTokenSaved,
  TelegramUsername,
} from "@j3-bots/contracts";
import { avatarSeed, createAvatar, stillFace } from "@j3-bots/design-tokens";
import { renderAvatarPhoto } from "@j3-bots/design-tokens/photo";
import { type I18n, createI18n, resolveLocale } from "@j3-bots/i18n";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FiberMap from "effect/FiberMap";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Base64Url from "effect/encoding/Base64Url";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { Attachments } from "../../attachments/Attachments.ts";
import { CommandReceipts } from "../../commands/CommandReceipts.ts";
import { DeviceAuth } from "../../auth/DeviceAuth.ts";
import { BotStore } from "../../bots/BotStore.ts";
import { ServerConfig } from "../../config.ts";
import { Devices } from "../../devices/Devices.ts";
import { Entries } from "../../entries/Entries.ts";
import { sha256Hex } from "../../hash.ts";
import { ChangeLog, scopeKey } from "../../persistence/ChangeLog.ts";
import { timeText } from "../../persistence/columns.ts";
import { Durability } from "../../persistence/Durability.ts";
import { transactional } from "../../persistence/transaction.ts";
import { Presence } from "../../presence/Presence.ts";
import { Reactions } from "../../reactions/Reactions.ts";
import { Cards, type CardAnswer } from "../../turns/Cards.ts";
import { Pipeline } from "../../turns/Pipeline.ts";
import { Tailscale } from "../../tailscale/Tailscale.ts";
import { Stops } from "../../turns/Stops.ts";
import { Voice } from "../../voice/Voice.ts";
import { ChannelTokens, type TokenHolder } from "../tokens/ChannelTokens.ts";
import { passageOf, relayedIn } from "./relay.ts";
import {
  type MiniAppPages,
  type Part,
  answerableHere,
  decodeChoice,
  opensMiniApp,
  partsOf,
  takesTypedAnswer,
} from "./render.ts";
import { type Account, type AccountRow, type BotRow, makeStore } from "./store.ts";
import { lateBatch, type Received, TelegramWidgets } from "./widgets/Widgets.ts";

// Telegram, a channel to the person's bots (decision 0133). Only the server
// talks to Telegram, over the Bot API (Bot API 10.5, **Read**), each Telegram
// bot with its own long poll, so nothing of J3 Bots is exposed to the
// internet for it.
//
// - The hub is the person's own bot. It links their Telegram account
//   (`/start <code>`, from a one-time link the apps show) and creates each of
//   their bots' Telegram bots as a managed bot (Bot API 9.6), which only they
//   can talk to (`setManagedBotAccessSettings`).
// - A bot's Telegram bot reads the person's messages into the bot's Telegram
//   conversation, as the operator's (`Pipeline.sendMessage` with the
//   `telegram` channel), and delivers what the bot writes there: the inbox.
// - What is written in the bot's Telegram conversation reaches Telegram by
//   following its changes (`changes`, scope `telegram:<botId>`), from where
//   it last delivered: the outbox. Each entry is sent once and edited after,
//   so a delivery cut short by a restart is completed, never repeated.
// - A bot's panel, and each app it made, open in Telegram as a Mini App
//   (decision 0136): a page of J3 Bots, at the server's public address or its
//   Tailscale route, which only the person's phone opens. Telegram is given
//   the page's address and never fetches it (**Assumed**). The page proves
//   itself with what Telegram signed (`openMiniApp`), and acts for that bot
//   alone (`MiniApps`).
//
// Updates from anyone but the linked account are read and passed over: a
// stranger who finds a bot's username reaches nothing. Every token is in the
// channels' tokens (`ChannelTokens`), never in the database or a log.

/** The hub's token: the channel's own account. */
const HUB: TokenHolder = { _tag: "channel" };
const botHolder = (botId: BotId): TokenHolder => ({ _tag: "bot", botId });

/** How long a link code works. */
const LINK_LIFETIME = Duration.minutes(10);
/** How long the hub waits for the person to confirm a bot it creates. */
const CREATING_LIFETIME = Duration.minutes(10);
/** How long a long poll waits for an update (seconds). */
const POLL_TIMEOUT_SECONDS = 25;
/** Failed polls in a row before an account reads as unreachable. */
const FAILURES_BEFORE_UNREACHABLE = 3;
/** How often a draft is shown again while the bot answers: before its 30 seconds fade it. */
const DRAFT_EVERY = Duration.seconds(20);
/** How often the outbox looks without a nudge. */
const OUTBOX_EVERY = Duration.minutes(1);
/** How often the hub tries again to revoke a released bot's token Telegram did not take. */
const REVOKE_EVERY = Duration.minutes(1);
/**
 * How often a bot's profile is checked again without a change of the bot, as
 * the Mini App's address may have changed, and the hub's Bot Management Mode,
 * which the person may have turned off in BotFather.
 */
const CHECK_EVERY = Duration.minutes(5);
/** How long after Telegram opened a Mini App its `initData` opens a session (decision 0136). */
const MINI_APP_PROOF_LIFETIME = Duration.hours(1);
/** How often the time of the last poll is recorded. */
const POLLED_EVERY = Duration.minutes(10);
/** What runs for each bot on Telegram, each in a fiber of its own. */
const BOT_WORKERS = ["poll", "outbox", "drafts", "profile"] as const;
type BotWorker = (typeof BOT_WORKERS)[number];
/** The longest a worker that stopped on a failure waits to start again. */
const RESTART_MAX = Duration.minutes(5);
/** How long Telegram keeps updates nobody fetched (Bot API, Getting updates). */
const KEPT_UPDATES = Duration.hours(24);
/** The one draft each bot shows: drafts with the same id are animated, and a message replaces it. */
const DRAFT_ID = 1;

const telegramTarget = (botId: BotId): Extract<EntryTarget, { readonly _tag: "telegram" }> => ({
  _tag: "telegram",
  botId,
});

/** A name as J3 Bots keeps one, from a Telegram user's. */
const nameOf = (user: User): string => {
  const whole = [user.first_name, user.last_name].filter((part) => part !== undefined).join(" ");
  return Option.getOrElse(Schema.decodeOption(Label)(whole.trim()), () => "Telegram");
};

const usernameOf = (user: { readonly username?: string }) =>
  user.username === undefined
    ? Option.none()
    : Schema.decodeOption(TelegramUsername)(user.username);

/**
 * A username to suggest for a bot's Telegram bot: its name's letters and
 * digits, and `_j3bot`, as Telegram asks a bot's username to end in `bot`.
 * The person can change it in Telegram's window before confirming.
 */
const suggestedUsername = (name: string): string => {
  const letters = name
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9]/g, "")
    .slice(0, 20);
  return `${letters.length >= 2 ? letters : "My"}_j3bot`;
};

/**
 * Telegram's public key for a Mini App's `signature`, hex, as the channel is
 * built with it: the production key Telegram publishes. Tests sign with a key
 * of their own (`makeWebAppSigner`).
 */
export class TelegramWebAppKey extends Context.Reference<string>(
  "@j3-bots/server/channels/telegram/Telegram/TelegramWebAppKey",
  { defaultValue: () => TELEGRAM_WEB_APP_KEYS.production },
) {}

/** The address of `place`'s Mini App page at `origin`. */
const miniAppPage = (origin: ServerOrigin, place: MiniAppPlace): string =>
  `${origin}${MINI_APP_PAGE}?${miniAppQuery(place)}`;

export class Telegram extends Context.Service<
  Telegram,
  {
    /** Telegram as the server has it now, then each change. */
    readonly status: Stream.Stream<TelegramStatus>;
    readonly setHub: (
      token: Redacted.Redacted<string>,
    ) => Effect.Effect<TelegramTokenSaved, Conflict>;
    readonly disconnect: Effect.Effect<void, Conflict>;
    readonly startLink: Effect.Effect<TelegramLink, Conflict>;
    readonly unlink: Effect.Effect<void, Conflict>;
    readonly addBot: (botId: BotId) => Effect.Effect<TelegramLink, NotFound | Conflict>;
    readonly setBotToken: (
      botId: BotId,
      token: Redacted.Redacted<string>,
    ) => Effect.Effect<TelegramTokenSaved, NotFound | Conflict>;
    readonly reconnectBot: (botId: BotId) => Effect.Effect<void, NotFound | Conflict>;
    readonly removeBot: (botId: BotId) => Effect.Effect<void, NotFound | Conflict>;
    /**
     * Sends again what Telegram refused of the bot's entry there, once its
     * outbox comes to it; nothing for an entry that is not undelivered.
     */
    readonly retryDelivery: (botId: BotId, entryId: EntryId) => Effect.Effect<void, NotFound>;
    /**
     * The linked account's device, when `initData` is what Telegram gave a
     * Mini App of the bot's Telegram bot, opened by that account within the
     * last hour (decision 0136), with when that hour ends; `NotAuthenticated`
     * otherwise, and for a bot not on Telegram.
     */
    readonly openMiniApp: (
      botId: BotId,
      initData: string,
    ) => Effect.Effect<
      { readonly deviceId: DeviceId; readonly provenUntil: DateTime.Utc },
      NotAuthenticated
    >;
    /**
     * Completes once a Mini App session the device opened for the bot ends:
     * the bot is taken off Telegram, or the account that opened it is no
     * longer the linked one. At once if either already holds.
     */
    readonly miniAppEnded: (botId: BotId, deviceId: DeviceId) => Effect.Effect<void>;
  }
>()("@j3-bots/server/channels/telegram/Telegram") {}

/** How one call to Telegram ended, in what the caller does next. */
type Outcome<A> =
  | { readonly _tag: "ok"; readonly value: A }
  | { readonly _tag: "failed"; readonly error: TelegramApiFailed };

const decodeFields = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Unknown));

/** The kinds an update says it is, as its fields name them: never what it carries. */
const updateKinds = (raw: unknown): string =>
  Option.match(decodeFields(raw), {
    onNone: () => "",
    onSome: (fields) =>
      Object.keys(fields)
        .filter((key) => key !== "update_id")
        .join(","),
  });

const outcome = <A, R>(effect: Effect.Effect<A, TelegramApiFailed, R>) =>
  effect.pipe(
    Effect.map((value): Outcome<A> => ({ _tag: "ok", value })),
    Effect.catchTag("TelegramApiFailed", (error) =>
      Effect.succeed<Outcome<A>>({ _tag: "failed", error }),
    ),
  );

/** Why the outbox stopped delivering for now. */
type Halt =
  | { readonly _tag: "later"; readonly after: Duration.Duration }
  | { readonly _tag: "blocked" }
  | { readonly _tag: "revoked" };

/** The parts already sent are on record, and are not sent again with the rest. */
const DISK_REFUSED: Halt = { _tag: "later", after: Duration.seconds(10) };

/** A disk that refuses is asked again for as long as it does. */
const OFFSET_RETRY = Schedule.min([Schedule.exponential("1 second"), Schedule.spaced("1 minute")]);

export const layer = Layer.effect(
  Telegram,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const transaction = transactional(sql);
    const store = makeStore(sql);
    const api = yield* TelegramBotApi;
    const durability = yield* Durability;
    const tokens = yield* ChannelTokens;
    const devices = yield* Devices;
    const auth = yield* DeviceAuth;
    const pipeline = yield* Pipeline;
    const cards = yield* Cards;
    const stops = yield* Stops;
    const reactions = yield* Reactions;
    const entries = yield* Entries;
    const attachments = yield* Attachments;
    const voice = yield* Voice;
    const receipts = yield* CommandReceipts;
    const changes = yield* ChangeLog;
    const bots = yield* BotStore;
    const presence = yield* Presence;
    const { publicOrigin } = yield* ServerConfig;
    const tailscale = yield* Tailscale;
    const telegramKey = yield* TelegramWebAppKey;
    const widgets = yield* TelegramWidgets;
    const fs = yield* FileSystem.FileSystem;
    const random = yield* SecureRandom.SecureRandom;
    const workers = yield* FiberMap.make<string>();
    const version = yield* SubscriptionRef.make(0);
    const statusChanged = SubscriptionRef.update(version, (n) => n + 1);

    // ----- status -------------------------------------------------------

    /**
     * Where Telegram opens the bots' Mini Apps: the server's public address,
     * which is https, or else where Tailscale serves it. None without either.
     */
    const miniAppOrigin: Effect.Effect<Option.Option<ServerOrigin>> = Option.isSome(publicOrigin)
      ? Effect.succeed(publicOrigin)
      : tailscale.servedOrigin;

    const readStatus = Effect.gen(function* () {
      const hub = yield* store.hub;
      const account = yield* store.account;
      const now = yield* DateTime.now;
      const creating = Option.filter(yield* store.creating, ({ expires_at }) =>
        DateTime.isGreaterThan(expires_at, now),
      );
      return {
        hub: Option.match(hub, {
          onNone: () => null,
          onSome: (row) => ({
            username: row.username,
            name: row.name,
            canManageBots: row.can_manage_bots,
            state: row.state,
          }),
        }),
        account: Option.match(account, {
          onNone: () => null,
          onSome: (row) => ({
            name: row.name,
            username: row.username,
            linkedAt: row.linked_at,
            deviceId: row.device_id,
          }),
        }),
        bots: (yield* store.bots).map((row) => ({
          botId: row.bot_id,
          username: row.username,
          managed: row.managed,
          state: row.state,
          blocked: row.blocked,
        })),
        creating: Option.match(creating, { onNone: () => null, onSome: ({ bot_id }) => bot_id }),
        miniApps: Option.isSome(yield* miniAppOrigin),
      } satisfies TelegramStatus;
    });

    const status = SubscriptionRef.changes(version).pipe(Stream.mapEffect(() => readStatus));

    /** The bot's roster row and the status, once a state of its Telegram bot changed. */
    const botChanged = (botId: BotId) =>
      changes.touch({ _tag: "bot", botId }).pipe(Effect.andThen(statusChanged));

    const recordState = Effect.fn("Telegram.recordState")(function* (
      account: Account,
      state: TelegramAccountState,
    ) {
      const changed = yield* store.setState(account, state);
      if (!changed) return;
      if (account._tag === "bot") yield* botChanged(account.botId);
      else yield* statusChanged;
    });

    // ----- tokens -------------------------------------------------------

    const tokenOf = (holder: TokenHolder) =>
      tokens
        .get("telegram", holder)
        .pipe(
          Effect.map(
            Option.flatMap((token) => Option.fromNullishOr(parseBotToken(Redacted.value(token)))),
          ),
        );

    /** The token as Telegram takes it, or why it does not. */
    const checkToken = Effect.fn("Telegram.checkToken")(function* (
      pasted: Redacted.Redacted<string>,
    ) {
      const token = parseBotToken(Redacted.value(pasted));
      if (token === null) return { _tag: "refused", reason: "not-a-token" } as const;
      const me = yield* outcome(api.call(token, "getMe", {}));
      if (me._tag === "failed") {
        return {
          _tag: "refused",
          reason: me.error.reason === "unauthorized" ? "unauthorized" : "unreachable",
        } as const;
      }
      const username = usernameOf(me.value);
      if (!me.value.is_bot || Option.isNone(username)) {
        return { _tag: "refused", reason: "not-a-token" } as const;
      }
      return { _tag: "valid", token, me: me.value, username: username.value } as const;
    });

    /** Whether a Telegram bot is already the hub or another bot's, than `except`'s. */
    const inUse = Effect.fn("Telegram.inUse")(function* (telegramId: number, except: BotId | null) {
      const hub = yield* store.hub;
      if (Option.isSome(hub) && hub.value.telegram_id === telegramId) return true;
      return (yield* store.bots).some(
        (row) => row.telegram_id === telegramId && row.bot_id !== except,
      );
    });

    // ----- sending ------------------------------------------------------

    /**
     * A bot's message shows no link preview: Telegram's servers would fetch
     * every address it names to make one, a link meant to be opened once
     * included.
     */
    const NO_PREVIEW = { link_preview_options: { is_disabled: true } } as const;

    const i18nOf = (account: AccountRow): I18n => createI18n(account.language);

    /** Text from a Telegram bot to the linked account, outside any conversation. */
    const tell = (token: BotToken, chatId: number, text: string) =>
      api.call(token, "sendMessage", { chat_id: chatId, text }).pipe(
        Effect.asVoid,
        Effect.catchTag("TelegramApiFailed", (error) =>
          Effect.logWarning("Telegram did not take a message of J3 Bots'").pipe(
            Effect.annotateLogs({ reason: error.reason }),
          ),
        ),
      );

    // ----- the hub ------------------------------------------------------

    const hubToken = Effect.gen(function* () {
      const token = yield* tokenOf(HUB).pipe(Effect.orElseSucceed(() => Option.none()));
      return token;
    });

    const watchRevocation = (deviceId: AccountRow["device_id"]) =>
      FiberMap.run(
        workers,
        "account",
      )(
        auth
          .revoked(deviceId)
          .pipe(
            Effect.andThen(
              sql`DELETE FROM telegram_account WHERE device_id = ${deviceId}`.pipe(Effect.orDie),
            ),
            Effect.andThen(statusChanged),
            Effect.andThen(stopBotWorkers),
          ),
      ).pipe(Effect.asVoid);

    const link = Effect.fn("Telegram.link")(function* (token: BotToken, code: string, from: User) {
      const language = resolveLocale([from.language_code ?? "en"]);
      const i18n = createI18n(language);
      const now = yield* DateTime.now;
      const used = yield* sql`
        DELETE FROM telegram_link_codes
        WHERE code_hash = ${sha256Hex(new TextEncoder().encode(code))} AND expires_at > ${timeText(now)}
        RETURNING code_hash
      `.pipe(Effect.orDie);
      if (used.length === 0) return yield* tell(token, from.id, i18n.t("telegram.linkExpired"));
      const name = nameOf(from);
      const username = Option.getOrNull(usernameOf(from));
      const deviceId = yield* transaction(
        Effect.gen(function* () {
          const before = yield* store.account;
          if (Option.isSome(before)) {
            yield* auth
              .revoke(before.value.device_id)
              .pipe(Effect.catchTag("NotFound", () => Effect.void));
          }
          yield* sql`DELETE FROM telegram_account`;
          const deviceId = yield* devices.mintChannel(
            username === null ? `Telegram · ${name}` : `Telegram · @${username}`,
          );
          yield* sql`
            INSERT INTO telegram_account (id, telegram_id, name, username, language, device_id, linked_at)
            VALUES (1, ${from.id}, ${name}, ${username}, ${language}, ${deviceId}, ${timeText(now)})
          `;
          return deviceId;
        }),
      ).pipe(Effect.orDie);
      yield* watchRevocation(deviceId);
      yield* statusChanged;
      yield* tell(token, from.id, i18n.t("telegram.linked"));
      yield* startBotWorkers;
    });

    /**
     * Restricts a bot the hub made to its owner, the person. Asked again at
     * every start, so a restriction that once failed is not left undone.
     */
    const restrictToOwner = Effect.fn("Telegram.restrictToOwner")(function* (telegramId: number) {
      const token = yield* hubToken;
      if (Option.isNone(token)) return;
      const restricted = yield* outcome(
        api.call(token.value, "setManagedBotAccessSettings", {
          user_id: telegramId,
          is_access_restricted: true,
        }),
      );
      if (restricted._tag === "failed") {
        yield* Effect.logWarning("Telegram did not restrict a managed bot to its owner").pipe(
          Effect.annotateLogs({ reason: restricted.error.reason }),
        );
      }
    });

    /**
     * A bot the hub made, new, or whose token or owner changed. One already
     * known reads on with its new token; a new one is the bot's the person is
     * creating.
     */
    const onManagedBot = Effect.fn("Telegram.onManagedBot")(function* (
      token: BotToken,
      created: NonNullable<TelegramUpdate["managed_bot"]>,
    ) {
      const account = yield* store.account;
      // Only the linked account's own bots: anyone can open the hub's link.
      if (Option.isNone(account) || created.user.id !== account.value.telegram_id) return;
      // A bot J3 Bots let go of, whose token changed, never stands for the one being created.
      if (yield* store.released(created.bot.id)) return;
      const username = usernameOf(created.bot);
      if (Option.isNone(username)) return yield* Effect.logWarning("A managed bot has no username");
      const known = (yield* store.bots).find((row) => row.telegram_id === created.bot.id);
      const creating = yield* store.creating;
      const now = yield* DateTime.now;
      const pending = Option.filter(creating, ({ expires_at }) =>
        DateTime.isGreaterThan(expires_at, now),
      );
      const botId = known?.bot_id ?? Option.getOrNull(Option.map(pending, ({ bot_id }) => bot_id));
      if (botId === null) {
        return yield* Effect.logInfo("A bot was created through the hub while none was asked for");
      }
      const issued = yield* outcome(
        api.call(token, "getManagedBotToken", { user_id: created.bot.id }),
      );
      if (issued._tag === "failed") {
        return yield* Effect.logWarning("Telegram gave no token for a managed bot").pipe(
          Effect.annotateLogs({ reason: issued.error.reason }),
        );
      }
      const botToken = parseBotToken(issued.value);
      if (botToken === null) return yield* Effect.logWarning("A managed bot's token reads as none");
      const saved = yield* saveBot({
        botId,
        telegramId: created.bot.id,
        username: username.value,
        managed: true,
        token: botToken,
      }).pipe(Effect.option);
      if (Option.isNone(saved)) {
        return yield* Effect.logWarning(
          "A managed bot's token could not be kept: the channels' tokens cannot be read",
        );
      }
      if (known !== undefined) return;
      const bot = yield* bots.find(botId);
      if (Option.isSome(bot)) {
        yield* tell(
          token,
          account.value.telegram_id,
          i18nOf(account.value).t("telegram.botReady", {
            name: bot.value.bot.profile.name,
            username: username.value,
          }),
        );
      }
    });

    const onHubUpdate = Effect.fn("Telegram.onHubUpdate")(function* (
      token: BotToken,
      update: TelegramUpdate,
    ) {
      if (update.managed_bot !== undefined) return yield* onManagedBot(token, update.managed_bot);
      const message = update.message;
      if (message === undefined || message.chat.type !== "private" || message.from === undefined) {
        return;
      }
      const start = /^\/start(?:@\w+)?\s+([A-Za-z0-9_-]{16,64})$/.exec(message.text ?? "");
      if (start?.[1] !== undefined) return yield* link(token, start[1], message.from);
      const account = yield* store.account;
      if (Option.isSome(account) && message.from.id === account.value.telegram_id) {
        yield* tell(token, message.from.id, i18nOf(account.value).t("telegram.hubOnly"));
      }
    });

    // ----- a bot's inbox ------------------------------------------------

    const commandOf = (row: BotRow, update: TelegramUpdate) =>
      CommandId.make(`tg:${row.telegram_id}:${update.update_id}`);

    /** The file a message carries, as `getFile` names it, with what to store it as. */
    const fileOf = (message: Message) => {
      const photo = message.photo?.toSorted((a, b) => b.width * b.height - a.width * a.height)[0];
      if (photo !== undefined) {
        return {
          file: photo,
          name: `photo-${message.message_id}.jpg`,
          type: "image/jpeg",
          voice: false,
        };
      }
      const note = message.voice;
      if (note !== undefined) {
        return {
          file: note,
          name: `voice-${message.message_id}.ogg`,
          type: note.mime_type ?? "audio/ogg",
          voice: true,
        };
      }
      const file: FileOf | undefined = message.document ?? message.audio ?? message.video;
      if (file === undefined) return null;
      return {
        file,
        name: file.file_name ?? `file-${message.message_id}`,
        type: file.mime_type ?? "application/octet-stream",
        voice: false,
      };
    };

    /**
     * The file of `message`, stored as the operator's; none when it carries
     * none or it is too big. A voice message is written down first, for its
     * bot to read (`Voice.transcribeFile`).
     */
    const receiveFile = Effect.fn("Telegram.receiveFile")(function* (
      token: BotToken,
      message: Message,
    ) {
      const found = fileOf(message);
      if (found === null) return { _tag: "none" } as const;
      if ((found.file.file_size ?? 0) > MAX_DOWNLOAD_BYTES) return { _tag: "too-big" } as const;
      const file = yield* outcome(api.call(token, "getFile", { file_id: found.file.file_id }));
      if (file._tag === "failed" || file.value.file_path === undefined) {
        return {
          _tag: file._tag === "failed" && file.error.reason === "too-big" ? "too-big" : "failed",
        } as const;
      }
      const bytes = yield* outcome(api.download(token, file.value.file_path, MAX_DOWNLOAD_BYTES));
      if (bytes._tag === "failed") {
        return { _tag: bytes.error.reason === "too-big" ? "too-big" : "failed" } as const;
      }
      const stored = yield* attachments
        .store({ name: found.name, mediaType: found.type, bytes: bytes.value })
        .pipe(Effect.option);
      if (Option.isNone(stored)) return { _tag: "failed" } as const;
      if (found.voice) {
        const words = yield* voice.transcribeFile({ _tag: "ogg", bytes: bytes.value });
        yield* attachments.setTranscript(
          stored.value.id,
          words._tag === "silent" ? { _tag: "none", reason: "failed" } : words,
        );
      }
      return { _tag: "stored", id: stored.value.id } as const;
    });

    /**
     * What a reply in Telegram quotes of its conversation: the message it
     * replies to, or the part of it it quotes, traced to the entry's words
     * (`passageOf`). A quote that fits no passage of the entry replies to
     * the whole message; a reply to anything but a message quotes nothing.
     */
    const quoteOf = Effect.fn("Telegram.quoteOf")(function* (row: BotRow, message: Message) {
      const replied = message.reply_to_message;
      if (replied === undefined) return null;
      const mapped = yield* store.entryOfMessage(row.bot_id, replied.message_id);
      if (Option.isNone(mapped)) return null;
      const found = yield* entries.find(mapped.value.entry_id);
      if (Option.isNone(found)) return null;
      const entry = found.value.entry;
      if (entry._tag !== "message" || entry.author._tag === "system") return null;
      const quote = message.quote;
      const passage =
        quote === undefined
          ? null
          : passageOf({
              entry,
              part: mapped.value.part,
              shown:
                replied.text !== undefined
                  ? { text: replied.text, entities: replied.entities ?? [] }
                  : { text: replied.caption ?? "", entities: replied.caption_entities ?? [] },
              quote,
            });
      return { entryId: entry.id, ...passage } satisfies QuoteRequest;
    });

    /** A typed answer to the card a reply answers, when the reply is to one that takes words. */
    const typedAnswer = Effect.fn("Telegram.typedAnswer")(function* (
      row: BotRow,
      message: Message,
      text: string,
    ) {
      const replied = message.reply_to_message;
      if (replied === undefined || text.trim() === "") return Option.none();
      const mapped = yield* store.entryOfMessage(row.bot_id, replied.message_id);
      if (Option.isNone(mapped)) return Option.none();
      const found = yield* entries.find(mapped.value.entry_id);
      if (Option.isNone(found)) return Option.none();
      const card = found.value.entry;
      if (card._tag !== "question" || card.status._tag !== "pending" || !takesTypedAnswer(card)) {
        return Option.none();
      }
      const [question] = card.whole ?? card.questions;
      return Option.some({
        entryId: card.id,
        answer: {
          _tag: "question",
          answers: { [question.id]: { optionIds: [], text } },
        } satisfies CardAnswer,
      });
    });

    const onBotMessage = Effect.fn("Telegram.onBotMessage")(function* (
      row: BotRow,
      token: BotToken,
      account: AccountRow,
      update: TelegramUpdate,
      message: Message,
    ) {
      const i18n = i18nOf(account);
      const bot = yield* bots.find(row.bot_id);
      if (Option.isNone(bot)) return;
      const botName = bot.value.bot.profile.name;
      const commandId = commandOf(row, update);
      const raw = message.text ?? message.caption ?? "";
      const entities = message.text !== undefined ? message.entities : message.caption_entities;
      if (/^\/stop(?:@\w+)?$/.test(raw.trim())) {
        return yield* stops
          .stopBot({ commandId, botId: row.bot_id })
          .pipe(Effect.catchTags({ NotFound: () => Effect.void, Conflict: () => Effect.void }));
      }
      // The chat's first message, which Telegram sends when the person opens it.
      if (/^\/start(?:@\w+)?$/.test(raw.trim())) return;
      // An update read again, after a stop between taking it and moving the
      // cursor on: its message is in, and its file is not downloaded twice.
      const sentBefore = yield* receipts.stored({
        commandId,
        method: "message.send",
        result: EntryId,
      });
      if (Option.isSome(sentBefore)) {
        return yield* store.mapMessage({
          entryId: sentBefore.value,
          part: 0,
          botId: row.bot_id,
          messageId: message.message_id,
        });
      }
      const text = fromTelegram(raw, entities ?? []).slice(0, MAX_MESSAGE_LENGTH);
      const answer = yield* typedAnswer(row, message, text);
      if (Option.isSome(answer)) {
        return yield* cards.answer({ commandId, ...answer.value }).pipe(
          Effect.catchTags({
            Conflict: () => tell(token, account.telegram_id, i18n.t("telegram.card.closed")),
            NotFound: () => tell(token, account.telegram_id, i18n.t("telegram.card.closed")),
            Invalid: () => tell(token, account.telegram_id, i18n.t("telegram.card.failed")),
          }),
        );
      }
      const file = yield* receiveFile(token, message);
      if (file._tag === "too-big")
        yield* tell(token, account.telegram_id, i18n.t("telegram.receiveTooBig"));
      const files: ReadonlyArray<AttachmentId> = file._tag === "stored" ? [file.id] : [];
      if (text.trim() === "" && files.length === 0) {
        if (file._tag === "none") {
          yield* tell(
            token,
            account.telegram_id,
            i18n.t("telegram.unsupported", { name: botName }),
          );
        } else if (file._tag === "failed") {
          yield* tell(token, account.telegram_id, i18n.t("telegram.sendFailed", { name: botName }));
        }
        return;
      }
      const quote = yield* quoteOf(row, message);
      const target = telegramTarget(row.bot_id);
      const sent = yield* pipeline
        .sendMessage(
          {
            commandId,
            target,
            text,
            attachments: files,
            ...(quote === null ? {} : { quotes: [quote] }),
            ...relayedIn(message),
          },
          { channel: "telegram" },
        )
        .pipe(Effect.option);
      if (Option.isNone(sent)) {
        return yield* tell(
          token,
          account.telegram_id,
          i18n.t("telegram.sendFailed", { name: botName }),
        );
      }
      yield* store.mapMessage({
        entryId: sent.value,
        part: 0,
        botId: row.bot_id,
        messageId: message.message_id,
      });
      // The person read the conversation, in Telegram, up to what they wrote.
      const written = yield* entries.find(sent.value);
      if (Option.isSome(written)) {
        yield* entries
          .markRead(target, written.value.entry.order)
          .pipe(Effect.catchTag("NotFound", () => Effect.void));
      }
    });

    const onCallback = Effect.fn("Telegram.onCallback")(function* (
      row: BotRow,
      token: BotToken,
      account: AccountRow,
      update: TelegramUpdate,
      callback: NonNullable<TelegramUpdate["callback_query"]>,
    ) {
      const i18n = i18nOf(account);
      const answerQuery = (text?: string) =>
        api
          .call(token, "answerCallbackQuery", {
            callback_query_id: callback.id,
            ...(text === undefined ? {} : { text }),
          })
          .pipe(Effect.ignore);
      const choice = callback.data === undefined ? null : decodeChoice(callback.data);
      const messageId = callback.message?.message_id;
      if (choice === null || messageId === undefined) return yield* answerQuery();
      const mapped = yield* store.entryOfMessage(row.bot_id, messageId);
      const found = Option.isNone(mapped)
        ? Option.none()
        : yield* entries.find(mapped.value.entry_id);
      if (Option.isNone(found)) return yield* answerQuery(i18n.t("telegram.card.closed"));
      const card = found.value.entry;
      let answer: CardAnswer | null = null;
      if (card._tag === "approval" && choice._tag === "approval") {
        answer = { _tag: "approval", decision: choice.decision };
      } else if (card._tag === "question" && choice._tag === "dismiss" && card.origin === "ask") {
        answer = { _tag: "dismiss" };
      } else if (card._tag === "question" && choice._tag === "option" && answerableHere(card)) {
        const [question] = card.whole ?? card.questions;
        const option = question.options[choice.index];
        if (option !== undefined) {
          answer = {
            _tag: "question",
            answers: { [question.id]: { optionIds: [option.id], text: null } },
          };
        }
      }
      if (answer === null) return yield* answerQuery(i18n.t("telegram.card.failed"));
      const answered = yield* cards
        .answer({ commandId: commandOf(row, update), entryId: card.id, answer })
        .pipe(
          Effect.as(null),
          Effect.catchTags({
            Conflict: () => Effect.succeed(i18n.t("telegram.card.closed")),
            NotFound: () => Effect.succeed(i18n.t("telegram.card.closed")),
            Invalid: () => Effect.succeed(i18n.t("telegram.card.failed")),
          }),
        );
      yield* answerQuery(answered ?? undefined);
    });

    const onReaction = Effect.fn("Telegram.onReaction")(function* (
      row: BotRow,
      reaction: NonNullable<TelegramUpdate["message_reaction"]>,
    ) {
      const mapped = yield* store.entryOfMessage(row.bot_id, reaction.message_id);
      if (Option.isNone(mapped)) return;
      const first = reaction.new_reaction.find((each) => each.type === "emoji")?.emoji;
      const emoji = first === undefined ? null : Schema.decodeOption(ReactionEmoji)(first);
      if (emoji !== null && Option.isNone(emoji)) return;
      yield* reactions
        .react({
          entryId: mapped.value.entry_id,
          emoji: emoji === null ? null : emoji.value,
          channel: "telegram",
        })
        .pipe(
          Effect.catchTags({
            NotFound: () => Effect.void,
            Conflict: () => Effect.void,
            Invalid: () => Effect.void,
          }),
        );
    });

    const onBotUpdate = Effect.fn("Telegram.onBotUpdate")(function* (
      botId: BotId,
      token: BotToken,
      update: TelegramUpdate,
      received: Received,
    ) {
      const found = yield* store.bot(botId);
      const account = yield* store.account;
      if (Option.isNone(found) || Option.isNone(account)) return;
      const row = found.value;
      // A widget's query is answered whoever sent it: with a refusal, but for the linked account.
      if (update.widget_query !== undefined) {
        return yield* widgets.answer({
          token,
          row,
          account: account.value,
          query: update.widget_query,
          received,
        });
      }
      const from =
        update.message?.from?.id ??
        update.callback_query?.from.id ??
        update.message_reaction?.user?.id ??
        update.stopped_message_generation?.chat.id ??
        update.my_chat_member?.from.id;
      // Strangers reach nothing; so does anything outside the private chat.
      if (from !== account.value.telegram_id) return;
      const chat =
        update.message?.chat ??
        update.callback_query?.message?.chat ??
        update.message_reaction?.chat ??
        update.stopped_message_generation?.chat ??
        update.my_chat_member?.chat;
      if (chat !== undefined && chat.type !== "private") return;
      // The person blocked it, or unblocked it; anything else they do there
      // says it is not blocked either.
      const blocked = update.my_chat_member?.new_chat_member.status === "kicked";
      if (yield* store.setBlocked(botId, blocked)) yield* botChanged(botId);
      if (!blocked) yield* wakeOutbox(botId);
      if (update.message !== undefined) {
        return yield* onBotMessage(row, token, account.value, update, update.message);
      }
      if (update.callback_query !== undefined) {
        return yield* onCallback(row, token, account.value, update, update.callback_query);
      }
      if (update.message_reaction !== undefined)
        return yield* onReaction(row, update.message_reaction);
      if (update.stopped_message_generation !== undefined) {
        yield* stops
          .stopBot({ commandId: commandOf(row, update), botId })
          .pipe(Effect.catchTags({ NotFound: () => Effect.void, Conflict: () => Effect.void }));
      }
    });

    // ----- polling ------------------------------------------------------

    /**
     * Reads `account`'s updates for as long as its token works and it is
     * there, handing each to `handle` with when its batch came and whether
     * it may be late ("Widgets"); then says which ended it.
     */
    const poll = Effect.fn("Telegram.poll")(function* (
      account: Account,
      token: BotToken,
      handle: (update: TelegramUpdate, received: Received) => Effect.Effect<void>,
    ) {
      // Updates come by polling only: a webhook set elsewhere would take them.
      yield* outcome(api.call(token, "deleteWebhook", {}));
      let failures = 0;
      let lastPolled = 0;
      let first = true;
      /** When the last batch came back, or null until one has. */
      let returned: number | null = null;
      while (true) {
        const cursor =
          account._tag === "hub"
            ? Option.map(yield* store.hub, (row) => row.next_update_id)
            : Option.map(yield* store.bot(account.botId), (row) => row.next_update_id);
        if (Option.isNone(cursor)) return "gone" as const;
        // Asking from an offset tells Telegram to forget the updates before it.
        yield* Effect.retry(durability.settled, OFFSET_RETRY).pipe(Effect.orDie);
        const asked = DateTime.toEpochMillis(yield* DateTime.now);
        const got = yield* outcome(
          api.call(token, "getUpdates", {
            offset: cursor.value,
            timeout: POLL_TIMEOUT_SECONDS,
            allowed_updates: ALLOWED_UPDATES,
          }),
        );
        if (got._tag === "failed") {
          const { reason, retryAfter } = got.error;
          if (reason === "unauthorized") {
            yield* recordState(account, "token-revoked");
            return "revoked" as const;
          }
          if (reason === "conflict") {
            yield* recordState(account, "conflict");
            yield* Effect.sleep(Duration.seconds(30));
            continue;
          }
          failures += 1;
          if (failures >= FAILURES_BEFORE_UNREACHABLE) yield* recordState(account, "unreachable");
          yield* Effect.sleep(
            reason === "rate-limited" && retryAfter !== undefined
              ? Duration.seconds(retryAfter)
              : Duration.seconds(Math.min(60, 2 ** failures)),
          );
          continue;
        }
        failures = 0;
        const at = DateTime.toEpochMillis(yield* DateTime.now);
        const received: Received = { at, late: lateBatch(returned, asked) };
        returned = at;
        yield* recordState(account, "active");
        if (account._tag === "bot") {
          const now = DateTime.toEpochMillis(yield* DateTime.now);
          if (first) yield* awayNotice(account.botId, now);
          if (now - lastPolled >= Duration.toMillis(POLLED_EVERY)) {
            yield* store.polled(account.botId);
            lastPolled = now;
          }
        }
        first = false;
        for (const raw of got.value) {
          const id = Schema.decodeUnknownOption(UpdateId)(raw);
          if (Option.isNone(id)) continue;
          const update = Schema.decodeUnknownOption(Update)(raw);
          if (Option.isSome(update)) {
            // One update that fails never holds back the ones after it.
            yield* handle(update.value, received).pipe(
              Effect.catchCause((cause) =>
                Effect.logError("A Telegram update was not handled", cause),
              ),
            );
          } else {
            yield* Effect.logWarning("A Telegram update did not read as one J3 Bots knows").pipe(
              Effect.annotateLogs({ kinds: updateKinds(raw) }),
            );
          }
          yield* store.setCursor(account, id.value.update_id + 1);
        }
      }
    });

    /**
     * Marks the gap, once a bot's Telegram bot reads again after more than a
     * day, where Telegram may have dropped what the person sent meanwhile: in
     * its Telegram conversation, which the outbox says in Telegram too.
     */
    const awayNotice = Effect.fn("Telegram.awayNotice")(function* (botId: BotId, now: number) {
      const row = yield* store.bot(botId);
      if (Option.isNone(row) || row.value.polled_at === null) return;
      const since = row.value.polled_at;
      if (now - DateTime.toEpochMillis(since) < Duration.toMillis(KEPT_UPDATES)) return;
      yield* entries.append({
        target: telegramTarget(botId),
        entry: {
          _tag: "notice",
          author: { _tag: "system" },
          notice: { _tag: "telegram-gap", since },
          retryable: false,
        },
      });
    });

    // ----- a bot's outbox -----------------------------------------------

    const outboxNudges = new Map<BotId, Queue.Queue<void>>();

    const wakeOutbox = (botId: BotId) =>
      Effect.suspend(() => {
        const queue = outboxNudges.get(botId);
        return queue === undefined
          ? Effect.void
          : Queue.offer(queue, undefined).pipe(Effect.asVoid);
      });

    /** One part sent, as the Telegram message it became, or none when Telegram refused it for good. */
    const sendPart = Effect.fn("Telegram.sendPart")(function* (
      token: BotToken,
      chatId: number,
      part: Exclude<Part, { readonly _tag: "widget" }>,
      silent: boolean,
    ) {
      const common = { chat_id: chatId, ...(silent ? { disable_notification: true } : {}) };
      if (part._tag === "text") {
        return yield* outcome(
          api.call(token, "sendMessage", {
            ...common,
            ...NO_PREVIEW,
            text: part.text.text,
            entities: part.text.entities,
            ...(part.keyboard === null || part.keyboard.inline_keyboard.length === 0
              ? {}
              : { reply_markup: part.keyboard }),
          }),
        );
      }
      // A file gone from the server since is passed over, as Telegram's refusal is.
      const stored = yield* attachments.open(part.attachment.id);
      const bytes = Option.isNone(stored)
        ? Option.none()
        : yield* fs.readFile(stored.value.path).pipe(Effect.option);
      if (Option.isNone(bytes)) {
        yield* Effect.logWarning("A file of an entry is gone; it is not sent to Telegram").pipe(
          Effect.annotateLogs({ attachmentId: part.attachment.id }),
        );
        return { _tag: "ok", value: null } satisfies Outcome<null>;
      }
      const file: OutgoingFile = {
        name: part.attachment.name,
        type: part.attachment.mediaType,
        bytes: bytes.value,
      };
      return yield* outcome(
        part.as === "photo"
          ? api.upload(token, "sendPhoto", common, file)
          : api.upload(token, "sendDocument", common, file),
      );
    });

    /** What the outbox does about a failed call: try later, stop, or pass over the part. */
    const failureOf = (error: TelegramApiFailed): Halt | null => {
      if (error.reason === "blocked") return { _tag: "blocked" };
      if (error.reason === "unauthorized") return { _tag: "revoked" };
      if (isTransient(error)) {
        return {
          _tag: "later",
          after: Duration.seconds(error.reason === "rate-limited" ? (error.retryAfter ?? 5) : 10),
        };
      }
      return null;
    };

    /**
     * The reaction the bot left on a message the person wrote in Telegram,
     * set there too, once it differs from the one Telegram shows.
     */
    const syncReaction = Effect.fn("Telegram.syncReaction")(function* (
      token: BotToken,
      chatId: number,
      entry: Extract<Entry, { readonly _tag: "message" }>,
      own: { readonly message_id: number; readonly reaction: string | null },
    ) {
      const mine = (entry.reactions ?? []).find((reaction) => reaction.by._tag === "bot");
      const emoji = mine === undefined ? null : reactionEmoji(mine.emoji);
      if (emoji === own.reaction) return { _tag: "ok", value: true } satisfies Outcome<true>;
      const got = yield* outcome(
        api.call(token, "setMessageReaction", {
          chat_id: chatId,
          message_id: own.message_id,
          reaction: emoji === null ? [] : [{ type: "emoji", emoji }],
        }),
      );
      if (got._tag === "ok") yield* store.reacted(entry.id, emoji);
      return got;
    });

    /** Delivers one entry of the bot's Telegram conversation, as it is now. */
    const deliverEntry = Effect.fn("Telegram.deliverEntry")(function* (
      row: BotRow,
      token: BotToken,
      account: AccountRow,
      entryId: EntryId,
    ): Effect.fn.Return<Halt | null> {
      const found = yield* entries.find(entryId);
      if (Option.isNone(found) || found.value.target._tag !== "telegram") return null;
      // What the person reads there cannot be taken back, a card's answer and
      // a reaction included: what it says is on the disk first.
      const onDisk = yield* Effect.result(durability.patiently);
      if (Result.isFailure(onDisk)) return DISK_REFUSED;
      const { entry } = found.value;
      const sent = yield* store.messagesOfEntry(entry.id);
      const chatId = account.telegram_id;
      // What the person wrote, in Telegram: only the bot's reaction on it goes back.
      if (entry._tag === "message" && entry.author._tag === "operator") {
        const [own] = sent;
        if (own === undefined) return null;
        const got = yield* syncReaction(token, chatId, entry, own);
        return got._tag === "failed" ? failureOf(got.error) : null;
      }
      const bot = yield* bots.find(row.bot_id);
      const names = {
        botName: Option.match(bot, { onNone: () => "", onSome: (b) => b.bot.profile.name }),
      };
      // Where Telegram is asked to open a Mini App, read only for what opens one.
      const pages: MiniAppPages = opensMiniApp(entry)
        ? Option.match(yield* miniAppOrigin, {
            onNone: () => null,
            onSome: (origin) => (place: MiniAppPlace) => miniAppPage(origin, place),
          })
        : null;
      const parts = partsOf(entry, names, pages, i18nOf(account));
      const silent = yield* presence.viewed(telegramTarget(row.bot_id));
      // Whether Telegram refused a part for good, which the person may have sent again.
      let refused = false;
      for (const [index, part] of parts.entries()) {
        const message = sent.find((each) => each.part === index);
        if (message !== undefined) {
          // A card shows how it was answered, in place.
          if (
            part._tag !== "text" ||
            (entry._tag !== "question" &&
              entry._tag !== "approval" &&
              entry._tag !== "browser-extension")
          )
            continue;
          const got = yield* outcome(
            api.call(token, "editMessageText", {
              ...NO_PREVIEW,
              chat_id: chatId,
              message_id: message.message_id,
              text: part.text.text,
              entities: part.text.entities,
              ...(part.keyboard === null ? {} : { reply_markup: part.keyboard }),
            }),
          );
          if (
            got._tag === "failed" &&
            got.error.reason !== "not-modified" &&
            got.error.reason !== "message-gone"
          ) {
            const halt = failureOf(got.error);
            if (halt !== null) return halt;
          }
          continue;
        }
        // The part before this one, which a power cut would have sent twice.
        const kept = yield* Effect.result(durability.patiently);
        if (Result.isFailure(kept)) return DISK_REFUSED;
        const got =
          part._tag === "widget"
            ? yield* outcome(
                widgets.send({
                  token,
                  chatId,
                  botId: row.bot_id,
                  widget: part.widget,
                  i18n: i18nOf(account),
                  silent,
                }),
              )
            : yield* sendPart(token, chatId, part, silent);
        if (got._tag === "failed") {
          const halt = failureOf(got.error);
          if (halt !== null) return halt;
          yield* Effect.logWarning("Telegram refused part of an entry; it is passed over").pipe(
            Effect.annotateLogs({ entryId: entry.id, reason: got.error.reason }),
          );
          refused = true;
          continue;
        }
        if (got.value !== null) {
          yield* store.mapMessage({
            entryId: entry.id,
            part: index,
            botId: row.bot_id,
            messageId: got.value.message_id,
          });
          // It reached the person: whatever was blocked is not anymore.
          if (row.blocked && (yield* store.setBlocked(row.bot_id, false))) {
            yield* botChanged(row.bot_id);
          }
        }
      }
      if (yield* store.setUndelivered(row.bot_id, entry.id, refused)) yield* botChanged(row.bot_id);
      const kept = yield* Effect.result(durability.patiently);
      return Result.isFailure(kept) ? DISK_REFUSED : null;
    });

    /**
     * The entries the person asked to be sent again, each as it is now,
     * before what is new: a refusal again keeps it undelivered.
     */
    const deliverRetries = Effect.fn("Telegram.deliverRetries")(function* (
      botId: BotId,
      token: BotToken,
    ): Effect.fn.Return<Halt | null> {
      const row = yield* store.bot(botId);
      const account = yield* store.account;
      if (Option.isNone(row) || Option.isNone(account)) return null;
      for (const { entry_id } of yield* store.retries(botId)) {
        const halt = yield* deliverEntry(row.value, token, account.value, entry_id);
        if (halt !== null) return halt;
      }
      return null;
    });

    /** Every change of the bot's Telegram conversation not yet delivered, oldest first. */
    const deliverPending = Effect.fn("Telegram.deliverPending")(function* (
      botId: BotId,
      token: BotToken,
    ): Effect.fn.Return<Halt | null> {
      while (true) {
        const row = yield* store.bot(botId);
        const account = yield* store.account;
        if (Option.isNone(row) || Option.isNone(account)) return null;
        const page = yield* store.pendingChanges(
          scopeKey({ _tag: "telegram", botId }),
          row.value.delivered_seq,
        );
        if (page.length === 0) return null;
        // Each entry once, at its first change, as it is now; then the page is done.
        const seen = new Set<string>();
        let through: Sequence = row.value.delivered_seq;
        for (const change of page) {
          if (!seen.has(change.entity_id)) {
            seen.add(change.entity_id);
            const halt = yield* deliverEntry(row.value, token, account.value, change.entity_id);
            if (halt !== null) {
              yield* store.delivered(botId, through);
              return halt;
            }
          }
          through = change.seq;
        }
        yield* store.delivered(botId, through);
      }
    });

    const outbox = Effect.fn("Telegram.outbox")(function* (botId: BotId, token: BotToken) {
      const nudges = yield* Queue.sliding<void>(1);
      outboxNudges.set(botId, nudges);
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          if (outboxNudges.get(botId) === nudges) outboxNudges.delete(botId);
        }),
      );
      const signals = yield* changes.subscribe;
      const scope = scopeKey({ _tag: "telegram", botId });
      yield* Stream.fromSubscription(signals).pipe(
        Stream.filter((changed) => scopeKey(changed) === scope),
        Stream.runForEach(() => Queue.offer(nudges, undefined)),
        Effect.forkScoped,
      );
      while (true) {
        yield* Queue.poll(nudges);
        const retried = yield* deliverRetries(botId, token);
        const halt = retried ?? (yield* deliverPending(botId, token));
        if (halt === null) {
          yield* Queue.take(nudges).pipe(Effect.timeoutOption(OUTBOX_EVERY));
          continue;
        }
        switch (halt._tag) {
          case "later":
            yield* Effect.sleep(halt.after);
            break;
          case "blocked":
            if (yield* store.setBlocked(botId, true)) yield* botChanged(botId);
            // Until the person unblocks it, or something new is to go there.
            yield* Queue.take(nudges);
            break;
          case "revoked":
            return yield* recordState({ _tag: "bot", botId }, "token-revoked");
        }
      }
    }, Effect.scoped);

    // ----- drafts and the profile ---------------------------------------

    const answering = (botId: BotId) =>
      sql<{ readonly live: number }>`
        SELECT EXISTS (
          SELECT 1 FROM turns t JOIN sessions s ON s.id = t.session_id
          WHERE s.bot_id = ${botId} AND t.audience = 'telegram' AND t.finished_at IS NULL
        ) AS live
      `.pipe(
        Effect.orDie,
        Effect.map(([row]) => row?.live === 1),
      );

    /** "Thinking…" in the chat, with a Stop button, while the bot answers there. */
    const drafts = Effect.fn("Telegram.drafts")(function* (botId: BotId, token: BotToken) {
      const signals = yield* changes.subscribe;
      const nudges = yield* Queue.sliding<void>(1);
      yield* Stream.fromSubscription(signals).pipe(
        Stream.filter((changed) => changed._tag === "bot" && changed.botId === botId),
        Stream.runForEach(() => Queue.offer(nudges, undefined)),
        Effect.forkScoped,
      );
      let shownAt = 0;
      while (true) {
        const account = yield* store.account;
        const now = DateTime.toEpochMillis(yield* DateTime.now);
        if (Option.isSome(account) && (yield* answering(botId))) {
          if (now - shownAt >= Duration.toMillis(DRAFT_EVERY)) {
            yield* api
              .call(token, "sendMessageDraft", {
                chat_id: account.value.telegram_id,
                draft_id: DRAFT_ID,
                can_stop: true,
              })
              .pipe(Effect.ignore);
            shownAt = now;
          }
          yield* Queue.take(nudges).pipe(Effect.timeoutOption(DRAFT_EVERY));
        } else {
          shownAt = 0;
          yield* Queue.take(nudges);
        }
      }
    }, Effect.scoped);

    /**
     * The photo last drawn for each bot, by what it was drawn from. Drawing and
     * encoding one holds the event loop about 170 ms, and a bot is touched at
     * every change of its state, so a touch that changes none of it draws
     * nothing. Each is drawn once after the server starts, so a change to how
     * avatars are drawn reaches Telegram after an update.
     */
    const drawn = new Map<
      BotId,
      { readonly from: string; readonly photo: Uint8Array; readonly digest: string }
    >();
    const photoOf = (botId: BotId, avatar: { readonly shape: string; readonly color: string }) => {
      const face = stillFace("idle", createAvatar(avatarSeed(botId), "idle").traits);
      const from = JSON.stringify([avatar.shape, avatar.color, face]);
      const last = drawn.get(botId);
      if (last?.from === from) return last;
      const photo = renderAvatarPhoto(avatar, face, PROFILE_PHOTO_SIZE);
      const next = { from, photo, digest: sha256Hex(photo) };
      drawn.set(botId, next);
      return next;
    };

    /**
     * `call`, again after the wait Telegram asks for while it limits the
     * bot's calls, at most three times in all: a call it still limits is
     * tried with the next change, or the next check.
     */
    const paced = <A>(
      call: Effect.Effect<A, TelegramApiFailed>,
      tries = 3,
    ): Effect.Effect<Outcome<A>> =>
      Effect.gen(function* () {
        const got = yield* outcome(call);
        if (got._tag !== "failed" || got.error.reason !== "rate-limited" || tries <= 1) return got;
        yield* Effect.sleep(Duration.seconds(got.error.retryAfter ?? 1));
        return yield* paced(call, tries - 1);
      });

    /**
     * The menu button last set on each bot's Telegram bot, by what it opens:
     * set again only when that changes, as the Mini App's address does with
     * no change of the bot, and once after the server starts.
     */
    const menus = new Map<BotId, string>();

    /** The bot's menu button: its panel, while Telegram can open it, else Telegram's own. */
    const syncMenu = Effect.fn("Telegram.syncMenu")(function* (botId: BotId, token: BotToken) {
      const account = yield* store.account;
      if (Option.isNone(account)) return;
      const { menu, set } = Option.match(yield* miniAppOrigin, {
        onNone: () => ({ menu: { type: "default" } as const, set: "default" }),
        onSome: (origin) => {
          const text = i18nOf(account.value).t("telegram.menu.panel");
          const url = miniAppPage(origin, { _tag: "panel", botId });
          return {
            menu: { type: "web_app", text, web_app: { url } } as const,
            set: `${text}\n${url}`,
          };
        },
      });
      if (menus.get(botId) === set) return;
      const got = yield* paced(api.call(token, "setChatMenuButton", { menu_button: menu }));
      if (got._tag === "ok") menus.set(botId, set);
    });

    /**
     * The bot's name, title, commands and face on its Telegram bot, when
     * they changed: its face as its still avatar, the one the apps show at
     * rest.
     */
    const syncProfile = Effect.fn("Telegram.syncProfile")(function* (
      botId: BotId,
      token: BotToken,
    ) {
      const row = yield* store.bot(botId);
      const bot = yield* bots.find(botId);
      const account = yield* store.account;
      if (Option.isNone(row) || Option.isNone(bot) || Option.isNone(account)) return;
      const { name, title, avatar } = bot.value.bot.profile;
      const i18n = i18nOf(account.value);
      const photo = photoOf(botId, avatar);
      // The photo as it is drawn, so a change to how avatars are drawn sends it again too.
      const digest = sha256Hex(
        new TextEncoder().encode([name, title, i18n.locale, photo.digest].join("\u0000")),
      );
      if (row.value.profile_digest === digest) return;
      const calls = [
        api.call(token, "setMyName", { name: name.slice(0, MAX_BOT_NAME_LENGTH) }),
        api.call(token, "setMyShortDescription", {
          short_description: title.slice(0, MAX_SHORT_DESCRIPTION_LENGTH),
        }),
        api.call(token, "setMyCommands", {
          commands: [{ command: "stop", description: i18n.t("telegram.command.stop") }],
        }),
        api.call(token, "setMySettings", { can_join_groups: false }),
        api.setProfilePhoto(token, { name: "avatar.jpg", type: "image/jpeg", bytes: photo.photo }),
      ];
      for (const call of calls) {
        const got = yield* paced(call);
        // Tried again with the next change, or the next check.
        if (got._tag === "failed") return;
      }
      yield* store.setProfileDigest(botId, digest);
    });

    /**
     * The bot's Telegram bot as the bot is, and, for one the hub made, its
     * owner's alone. Checked again every few minutes too, for the Mini App's
     * address, which changes with no change of the bot.
     */
    const profiles = Effect.fn("Telegram.profiles")(function* (botId: BotId, token: BotToken) {
      const signals = yield* changes.subscribe;
      const row = yield* store.bot(botId);
      if (Option.isSome(row) && row.value.managed) yield* restrictToOwner(row.value.telegram_id);
      const sync = Effect.andThen(syncProfile(botId, token), syncMenu(botId, token));
      yield* sync;
      yield* Stream.fromSubscription(signals).pipe(
        Stream.filter((changed) => changed._tag === "bot" && changed.botId === botId),
        Stream.debounce(Duration.seconds(2)),
        Stream.merge(Stream.tick(CHECK_EVERY)),
        Stream.runForEach(() => sync),
      );
    }, Effect.scoped);

    // ----- workers ------------------------------------------------------

    /**
     * Runs a worker until it ends by itself, as a poll whose token stopped
     * working does. One that stops on a failure starts again: soon, then less
     * often, at most every 5 minutes, and soon again once it ran a while.
     */
    const keep = Effect.fn("Telegram.keep")(function* <E, R>(
      what: string,
      effect: Effect.Effect<void, E, R>,
    ) {
      let failures = 0;
      while (true) {
        const started = DateTime.toEpochMillis(yield* DateTime.now);
        const exit = yield* Effect.exit(effect);
        if (Exit.isSuccess(exit) || Cause.hasInterruptsOnly(exit.cause)) return;
        const ran = DateTime.toEpochMillis(yield* DateTime.now) - started;
        failures = ran >= Duration.toMillis(RESTART_MAX) ? 1 : failures + 1;
        yield* Effect.logError(`Telegram's ${what} stopped, and starts again`, exit.cause);
        yield* Effect.sleep(
          Duration.min(Duration.seconds(2 ** Math.min(failures, 9)), RESTART_MAX),
        );
      }
    });

    const startBot = Effect.fn("Telegram.startBot")(function* (botId: BotId) {
      const token = yield* tokenOf(botHolder(botId)).pipe(
        Effect.orElseSucceed(() => Option.none()),
      );
      if (Option.isNone(token)) return;
      const account: Account = { _tag: "bot", botId };
      yield* FiberMap.run(
        workers,
        `poll:${botId}`,
      )(
        keep(
          "poll",
          poll(account, token.value, (update, received) =>
            onBotUpdate(botId, token.value, update, received),
          ).pipe(
            // Its Telegram bot went with the bot, deleted: so does the rest of
            // its work, and the hub revokes its token.
            Effect.andThen((ended) =>
              ended === "gone"
                ? stopBot(botId, "poll").pipe(
                    Effect.andThen(Queue.offer(revocationNudges, undefined)),
                  )
                : Effect.void,
            ),
          ),
        ),
      );
      yield* FiberMap.run(workers, `outbox:${botId}`)(keep("outbox", outbox(botId, token.value)));
      yield* FiberMap.run(workers, `drafts:${botId}`)(keep("drafts", drafts(botId, token.value)));
      yield* FiberMap.run(
        workers,
        `profile:${botId}`,
      )(keep("profile", profiles(botId, token.value)));
    });

    /** Stops the bot's workers, but for `but`, the one that asks. */
    const stopBot = Effect.fn("Telegram.stopBot")(function* (
      botId: BotId,
      but: BotWorker | null = null,
    ) {
      for (const kind of BOT_WORKERS) {
        if (kind !== but) yield* FiberMap.remove(workers, `${kind}:${botId}`);
      }
    });

    /**
     * A bot deleted goes with its Telegram bot, whose row goes with it: its
     * work stops at once, the hub revokes its token, and its Mini App
     * sessions end, rather than when its poll next looks.
     */
    const followDeletions = Effect.gen(function* () {
      const signals = yield* changes.subscribe;
      yield* Stream.fromSubscription(signals).pipe(
        Stream.runForEach((changed) =>
          Effect.gen(function* () {
            if (changed._tag !== "bot") return;
            if (!(yield* FiberMap.has(workers, `poll:${changed.botId}`))) return;
            if (Option.isSome(yield* store.bot(changed.botId))) return;
            yield* stopBot(changed.botId);
            yield* Queue.offer(revocationNudges, undefined);
            yield* statusChanged;
          }),
        ),
      );
    }).pipe(Effect.scoped);

    const startBotWorkers = Effect.gen(function* () {
      if (Option.isNone(yield* store.account)) return;
      for (const row of yield* store.bots) yield* startBot(row.bot_id);
    });

    const stopBotWorkers = Effect.gen(function* () {
      for (const row of yield* store.bots) yield* stopBot(row.bot_id);
    });

    /**
     * Turns on the hub's Bot Management Mode, with which it creates the bots'
     * Telegram bots, when `me`, its `getMe`, says it is off (`setMySettings`,
     * Bot API 10.5), and answers whether it is on as `getMe` then says. Off
     * when Telegram refuses it or does not answer: the person turns it on in
     * BotFather then, or J3 Bots tries again at the next check.
     */
    const turnOnManagement = Effect.fn("Telegram.turnOnManagement")(function* (
      token: BotToken,
      me: BotFullInfo,
    ) {
      if (me.can_manage_bots) return true;
      const set = yield* outcome(api.call(token, "setMySettings", { can_manage_bots: true }));
      if (set._tag === "failed") {
        yield* Effect.logWarning("Telegram did not turn on the hub's Bot Management Mode").pipe(
          Effect.annotateLogs({ reason: set.error.reason }),
        );
        return false;
      }
      const after = yield* outcome(api.call(token, "getMe", {}));
      return after._tag === "ok" && after.value.can_manage_bots;
    });

    /**
     * The hub's worker that keeps its Bot Management Mode on: checked every
     * few minutes, `now` first, and turned on again whenever it is off.
     */
    const management = Effect.fn("Telegram.management")(function* (token: BotToken, now: boolean) {
      if (!now) yield* Effect.sleep(CHECK_EVERY);
      while (true) {
        const me = yield* outcome(api.call(token, "getMe", {}));
        if (me._tag === "ok") {
          const on = yield* turnOnManagement(token, me.value);
          if (yield* store.setCanManageBots(on)) yield* statusChanged;
        }
        yield* Effect.sleep(CHECK_EVERY);
      }
    });

    /**
     * Starts the hub's workers, as the server `starts`, once its token was
     * `saved` (its Bot Management Mode just turned on, so checked again only
     * later), or while it stays only to revoke tokens as Telegram is
     * `turning-off`, when Bot Management is not kept on.
     */
    const startHub = Effect.fn("Telegram.startHub")(function* (
      as: "starts" | "saved" | "turning-off",
    ) {
      const token = yield* hubToken;
      if (Option.isNone(token)) return;
      yield* FiberMap.run(
        workers,
        "hub",
      )(
        keep(
          "hub",
          poll({ _tag: "hub" }, token.value, (update) => onHubUpdate(token.value, update)),
        ),
      );
      yield* FiberMap.run(workers, "revocations")(keep("revocations", revocations(token.value)));
      if (as === "turning-off") return;
      yield* FiberMap.run(
        workers,
        "management",
      )(keep("management", management(token.value, as === "starts")));
    });

    // ----- revoking the tokens of the bots J3 Bots let go of -------------

    const revocationNudges = yield* Queue.sliding<void>(1);

    /**
     * Revokes the token of the released managed bot `telegramId` through the
     * hub (`replaceManagedBotToken`), dropping the new one it gives. Telegram
     * refusing for good, as for a bot deleted in BotFather already, leaves
     * nothing to revoke; Telegram not answering leaves it for later; a hub
     * whose own token is refused can revoke nothing.
     */
    const revokeOne = Effect.fn("Telegram.revokeOne")(function* (
      token: BotToken,
      telegramId: number,
    ) {
      const replaced = yield* outcome(
        api.call(token, "replaceManagedBotToken", { user_id: telegramId }),
      );
      if (replaced._tag === "ok") {
        yield* store.revoked(telegramId);
        return "revoked" as const;
      }
      if (replaced.error.reason === "unauthorized") {
        yield* recordState({ _tag: "hub" }, "token-revoked");
        return "hub-refused" as const;
      }
      if (isTransient(replaced.error)) return "later" as const;
      yield* Effect.logWarning("Telegram did not revoke a released bot's token").pipe(
        Effect.annotateLogs({ reason: replaced.error.reason }),
      );
      yield* store.revoked(telegramId);
      return "revoked" as const;
    });

    /** The hub's worker that revokes what is pending, as soon as Telegram takes it. */
    const revocations = Effect.fn("Telegram.revocations")(function* (token: BotToken) {
      while (true) {
        yield* Queue.poll(revocationNudges);
        for (const telegramId of yield* store.pendingRevocations) {
          const done = yield* revokeOne(token, telegramId);
          if (done === "hub-refused") return;
          if (done === "later") break;
        }
        yield* Queue.take(revocationNudges).pipe(Effect.timeoutOption(REVOKE_EVERY));
      }
    });

    /**
     * Revokes what is pending with the hub's `token` now: "later" while
     * Telegram does not answer, with what it did revoke kept as revoked.
     */
    const revokePending = Effect.fn("Telegram.revokePending")(function* (token: BotToken) {
      for (const telegramId of yield* store.pendingRevocations) {
        const done = yield* revokeOne(token, telegramId);
        if (done === "hub-refused") return "done" as const;
        if (done === "later") return "later" as const;
      }
      return "done" as const;
    });

    // ----- what the apps ask --------------------------------------------

    const saveBot = Effect.fn("Telegram.saveBot")(function* (input: {
      readonly botId: BotId;
      readonly telegramId: number;
      readonly username: TelegramUsername;
      readonly managed: boolean;
      readonly token: BotToken;
    }) {
      yield* tokens.put("telegram", botHolder(input.botId), input.token);
      yield* stopBot(input.botId);
      // Another Telegram bot, or another token of it: its menu button is set anew.
      menus.delete(input.botId);
      const at = yield* store.now;
      yield* transaction(
        Effect.gen(function* () {
          const from = yield* store.newestChange;
          yield* sql`
            INSERT INTO telegram_conversations (bot_id, created_at) VALUES (${input.botId}, ${at})
            ON CONFLICT (bot_id) DO NOTHING
          `;
          // Another Telegram bot is another chat, whose messages count from 1
          // again: what was mapped of the one before names nothing in it.
          const before = yield* store.bot(input.botId);
          if (Option.isSome(before) && before.value.telegram_id !== input.telegramId) {
            yield* sql`DELETE FROM telegram_bots WHERE bot_id = ${input.botId}`;
          }
          // A Telegram bot new to the bot starts with what is written from now on.
          yield* sql`
            INSERT INTO telegram_bots (
              bot_id, telegram_id, username, managed, state, blocked, next_update_id,
              delivered_seq, created_at, updated_at
            ) VALUES (
              ${input.botId}, ${input.telegramId}, ${input.username}, ${input.managed ? 1 : 0},
              'active', 0, 0, ${from}, ${at}, ${at}
            )
            ON CONFLICT (bot_id) DO UPDATE SET
              username = excluded.username, managed = excluded.managed, state = 'active',
              blocked = 0, profile_digest = NULL, updated_at = excluded.updated_at
          `;
          // The bot has its Telegram bot: the hub waits to create none for it.
          yield* sql`DELETE FROM telegram_creating WHERE bot_id = ${input.botId}`;
        }),
      ).pipe(Effect.orDie);
      yield* botChanged(input.botId);
      yield* startBot(input.botId);
    });

    const setHub = Effect.fn("Telegram.setHub")(function* (pasted: Redacted.Redacted<string>) {
      const checked = yield* checkToken(pasted);
      if (checked._tag === "refused")
        return { _tag: "refused", reason: checked.reason } satisfies TelegramTokenSaved;
      const hub = yield* store.hub;
      const sameHub = Option.isSome(hub) && hub.value.telegram_id === checked.me.id;
      if (!sameHub && (yield* inUse(checked.me.id, null))) {
        return { _tag: "refused", reason: "in-use" } satisfies TelegramTokenSaved;
      }
      yield* tokens.put("telegram", HUB, checked.token);
      yield* FiberMap.remove(workers, "hub");
      yield* FiberMap.remove(workers, "management");
      const manages = yield* turnOnManagement(checked.token, checked.me);
      const at = yield* store.now;
      yield* transaction(
        Effect.gen(function* () {
          // Another hub: the account was linked through the one before.
          if (!sameHub) {
            const account = yield* store.account;
            if (Option.isSome(account)) {
              yield* auth
                .revoke(account.value.device_id)
                .pipe(Effect.catchTag("NotFound", () => Effect.void));
            }
            yield* sql`DELETE FROM telegram_account`;
            yield* sql`DELETE FROM telegram_link_codes`;
            yield* sql`DELETE FROM telegram_creating`;
          }
          yield* sql`
            INSERT INTO telegram_hub (
              id, telegram_id, username, name, can_manage_bots, state, next_update_id,
              created_at, updated_at
            ) VALUES (
              1, ${checked.me.id}, ${checked.username}, ${nameOf(checked.me)},
              ${manages ? 1 : 0}, 'active', 0, ${at}, ${at}
            )
            ON CONFLICT (id) DO UPDATE SET
              telegram_id = excluded.telegram_id, username = excluded.username,
              name = excluded.name, can_manage_bots = excluded.can_manage_bots, state = 'active',
              next_update_id = CASE WHEN telegram_hub.telegram_id = excluded.telegram_id
                THEN telegram_hub.next_update_id ELSE 0 END,
              updated_at = excluded.updated_at
          `;
        }),
      ).pipe(Effect.orDie);
      if (!sameHub) yield* stopBotWorkers;
      yield* statusChanged;
      yield* startHub("saved");
      return { _tag: "saved" } satisfies TelegramTokenSaved;
    });

    /**
     * Turns Telegram off, in an order no update of Telegram's can undo: with
     * the hub's token in hand, nothing reads on or answers any more, so no
     * update can hand back the token of a bot being let go of; the account
     * and the bots go at once, released for the hub to revoke (migration
     * 0085); the hub revokes them; and only then is the hub forgotten. While
     * Telegram does not answer, the hub stays, with nothing else, revoking
     * what is left as soon as Telegram answers, and turning off again ends it.
     */
    const disconnect = Effect.fn("Telegram.disconnect")(function* () {
      const rows = yield* store.bots;
      // Secrets that cannot be read now leave everything as it was; a file
      // that does not open holds no token anything can use, and starts again.
      const hub = yield* tokenOf(HUB).pipe(
        Effect.catchIf(
          (error) => error.reason === "secrets-damaged",
          () => Effect.succeed(Option.none<BotToken>()),
        ),
      );
      yield* FiberMap.clear(workers);
      yield* transaction(
        Effect.gen(function* () {
          const account = yield* store.account;
          if (Option.isSome(account)) {
            yield* auth
              .revoke(account.value.device_id)
              .pipe(Effect.catchTag("NotFound", () => Effect.void));
          }
          yield* sql`DELETE FROM telegram_account`;
          yield* sql`DELETE FROM telegram_bots`;
          yield* sql`DELETE FROM telegram_creating`;
          yield* sql`DELETE FROM telegram_link_codes`;
        }),
      ).pipe(Effect.orDie);
      // Tokens that cannot be deleted now are forgotten as Telegram next starts.
      yield* Effect.forEach(rows, (row) => tokens.remove("telegram", botHolder(row.bot_id)), {
        discard: true,
      }).pipe(
        Effect.catchTag("Conflict", () =>
          Effect.logWarning("Telegram's bots' tokens could not be deleted"),
        ),
      );
      for (const row of rows) yield* changes.touch({ _tag: "bot", botId: row.bot_id });
      yield* statusChanged;
      if (Option.isSome(hub) && (yield* revokePending(hub.value)) === "later") {
        yield* startHub("turning-off");
        return yield* new Conflict({ reason: "telegram-unreachable" });
      }
      yield* transaction(
        Effect.gen(function* () {
          // Revoked, or with no hub to revoke them with.
          yield* sql`UPDATE telegram_released SET revoke_pending = 0`;
          yield* sql`DELETE FROM telegram_hub`;
        }),
      ).pipe(Effect.orDie);
      yield* tokens
        .removeChannel("telegram")
        .pipe(
          Effect.catchTag("Conflict", () =>
            Effect.logWarning("Telegram's hub token could not be deleted"),
          ),
        );
      yield* statusChanged;
    });

    const requireHub = Effect.gen(function* () {
      const hub = yield* store.hub;
      if (Option.isNone(hub)) return yield* new Conflict({ reason: "telegram-not-set-up" });
      return hub.value;
    });

    const startLink = Effect.fn("Telegram.startLink")(function* () {
      const hub = yield* requireHub;
      // 128 bits, in the letters a `start` parameter takes.
      const code = Base64Url.encode(yield* random.randomBytes(16));
      const now = yield* DateTime.now;
      const expiresAt = DateTime.addDuration(now, LINK_LIFETIME);
      yield* sql`
        INSERT INTO telegram_link_codes (code_hash, expires_at)
        VALUES (${sha256Hex(new TextEncoder().encode(code))}, ${timeText(expiresAt)})
      `.pipe(Effect.orDie);
      yield* sql`DELETE FROM telegram_link_codes WHERE expires_at <= ${timeText(now)}`.pipe(
        Effect.orDie,
      );
      return {
        url: `https://t.me/${hub.username}?start=${code}`,
        expiresAt,
      } satisfies TelegramLink;
    });

    const unlink = Effect.fn("Telegram.unlink")(function* () {
      const account = yield* store.account;
      if (Option.isNone(account)) return;
      yield* auth
        .revoke(account.value.device_id)
        .pipe(Effect.catchTag("NotFound", () => Effect.void));
      yield* sql`DELETE FROM telegram_account`.pipe(Effect.orDie);
      yield* FiberMap.remove(workers, "account");
      yield* stopBotWorkers;
      yield* statusChanged;
    });

    const requireBot = Effect.fn("Telegram.requireBot")(function* (botId: BotId) {
      const bot = yield* bots.find(botId);
      if (Option.isNone(bot)) return yield* new NotFound({ resource: "bot" });
      return bot.value.bot;
    });

    const addBot = Effect.fn("Telegram.addBot")(function* (botId: BotId) {
      const bot = yield* requireBot(botId);
      const hub = yield* requireHub;
      if (Option.isNone(yield* store.account))
        return yield* new Conflict({ reason: "telegram-not-linked" });
      if (!hub.can_manage_bots) return yield* new Conflict({ reason: "telegram-unmanaged" });
      const expiresAt = DateTime.addDuration(yield* DateTime.now, CREATING_LIFETIME);
      yield* sql`
        INSERT INTO telegram_creating (id, bot_id, expires_at) VALUES (1, ${botId}, ${timeText(expiresAt)})
        ON CONFLICT (id) DO UPDATE SET bot_id = excluded.bot_id, expires_at = excluded.expires_at
      `.pipe(Effect.orDie);
      yield* statusChanged;
      // The status stops saying so once the wait is over.
      yield* FiberMap.run(
        workers,
        "creating",
      )(Effect.sleep(CREATING_LIFETIME).pipe(Effect.andThen(statusChanged)));
      const name = encodeURIComponent(bot.profile.name.slice(0, MAX_BOT_NAME_LENGTH));
      return {
        url: `https://t.me/newbot/${hub.username}/${suggestedUsername(bot.profile.name)}?name=${name}`,
        expiresAt,
      } satisfies TelegramLink;
    });

    const setBotToken = Effect.fn("Telegram.setBotToken")(function* (
      botId: BotId,
      pasted: Redacted.Redacted<string>,
    ) {
      yield* requireBot(botId);
      if (Option.isNone(yield* store.account))
        return yield* new Conflict({ reason: "telegram-not-linked" });
      const checked = yield* checkToken(pasted);
      if (checked._tag === "refused")
        return { _tag: "refused", reason: checked.reason } satisfies TelegramTokenSaved;
      if (yield* inUse(checked.me.id, botId)) {
        return { _tag: "refused", reason: "in-use" } satisfies TelegramTokenSaved;
      }
      yield* saveBot({
        botId,
        telegramId: checked.me.id,
        username: checked.username,
        managed: false,
        token: checked.token,
      });
      yield* statusChanged;
      return { _tag: "saved" } satisfies TelegramTokenSaved;
    });

    const reconnectBot = Effect.fn("Telegram.reconnectBot")(function* (botId: BotId) {
      const row = yield* store.bot(botId);
      if (Option.isNone(row)) return yield* new NotFound({ resource: "bot" });
      if (!row.value.managed) return yield* new Conflict({ reason: "telegram-unmanaged" });
      yield* requireHub;
      const token = yield* hubToken;
      if (Option.isNone(token)) return yield* new Conflict({ reason: "telegram-not-set-up" });
      const issued = yield* outcome(
        api.call(token.value, "replaceManagedBotToken", { user_id: row.value.telegram_id }),
      );
      if (issued._tag === "failed") {
        // The hub's own token stopped working, which its state says.
        if (issued.error.reason === "unauthorized") {
          yield* recordState({ _tag: "hub" }, "token-revoked");
        }
        return yield* new Conflict({
          reason: isTransient(issued.error) ? "telegram-unreachable" : "telegram-refused",
        });
      }
      const fresh = parseBotToken(issued.value);
      if (fresh === null) return yield* new Conflict({ reason: "telegram-refused" });
      yield* saveBot({
        botId,
        telegramId: row.value.telegram_id,
        username: row.value.username,
        managed: true,
        token: fresh,
      });
      yield* statusChanged;
    });

    // Taking a bot off Telegram, and turning Telegram off, forget the tokens
    // first: tokens that cannot be read then leave everything as it was, for
    // the person to try again.
    const removeBot = Effect.fn("Telegram.removeBot")(function* (botId: BotId) {
      if (Option.isNone(yield* store.bot(botId))) return yield* new NotFound({ resource: "bot" });
      yield* tokens.remove("telegram", botHolder(botId));
      // Released by the row's going (migration 0085), its token revoked by the hub.
      yield* sql`DELETE FROM telegram_bots WHERE bot_id = ${botId}`.pipe(Effect.orDie);
      yield* stopBot(botId);
      yield* botChanged(botId);
      yield* Queue.offer(revocationNudges, undefined);
    });

    const retryDelivery = Effect.fn("Telegram.retryDelivery")(function* (
      botId: BotId,
      entryId: EntryId,
    ) {
      if (Option.isNone(yield* store.bot(botId))) return yield* new NotFound({ resource: "bot" });
      if (!(yield* store.requestRetry(botId, entryId))) return;
      yield* botChanged(botId);
      yield* wakeOutbox(botId);
    });

    // A token nothing here names any more is forgotten before anything
    // starts: one an import left behind with the home it replaced, or one
    // saved before a rollback.
    const forgetUnnamed = Effect.gen(function* () {
      const hub = yield* store.hub;
      const named = new Set((yield* store.bots).map((row) => row.bot_id));
      for (const holder of yield* tokens.holders("telegram")) {
        const known = holder._tag === "channel" ? Option.isSome(hub) : named.has(holder.botId);
        if (!known) yield* tokens.remove("telegram", holder);
      }
    });

    // ----- Mini Apps ----------------------------------------------------

    const openMiniApp = Effect.fn("Telegram.openMiniApp")(function* (
      botId: BotId,
      initData: string,
    ) {
      const row = yield* store.bot(botId);
      const account = yield* store.account;
      const token = yield* tokenOf(botHolder(botId)).pipe(
        Effect.orElseSucceed(() => Option.none()),
      );
      if (Option.isNone(row) || Option.isNone(account) || Option.isNone(token)) {
        return yield* new NotAuthenticated();
      }
      const read = verifyWebAppInit({
        initData,
        token: token.value,
        now: yield* DateTime.now,
        maxAge: MINI_APP_PROOF_LIFETIME,
        telegramKey,
      });
      if (Result.isFailure(read)) {
        yield* Effect.logDebug(`A Mini App's initData was refused as ${read.failure}`);
        return yield* new NotAuthenticated();
      }
      if (read.success.user.id !== account.value.telegram_id) {
        yield* Effect.logDebug("A Mini App was opened by someone other than the linked account");
        return yield* new NotAuthenticated();
      }
      return {
        deviceId: account.value.device_id,
        provenUntil: DateTime.addDuration(read.success.openedAt, MINI_APP_PROOF_LIFETIME),
      };
    });

    const miniAppEnded = (botId: BotId, deviceId: DeviceId) =>
      SubscriptionRef.changes(version).pipe(
        Stream.mapEffect(() =>
          Effect.all([store.bot(botId), store.account]).pipe(
            Effect.map(
              ([row, account]) =>
                Option.isNone(row) ||
                Option.isNone(account) ||
                account.value.device_id !== deviceId,
            ),
          ),
        ),
        Stream.filter((ended) => ended),
        Stream.runHead,
        Effect.asVoid,
        Effect.orDie,
      );

    // Telegram reads on for as long as the server runs, once its tokens can
    // be read at the start. Until then it waits, as its tokens' service logs.
    const start = Effect.gen(function* () {
      yield* Effect.forkScoped(followDeletions);
      yield* startHub("starts");
      const account = yield* store.account;
      if (Option.isSome(account)) yield* watchRevocation(account.value.device_id);
      yield* startBotWorkers;
    }).pipe(Effect.catchCause((cause) => Effect.logError("Telegram did not start", cause)));
    const readable = yield* forgetUnnamed.pipe(
      Effect.as(true),
      Effect.catchTag("Conflict", () => Effect.succeed(false)),
    );
    if (readable) yield* Effect.forkScoped(start);

    return Telegram.of({
      status,
      setHub,
      disconnect: disconnect(),
      startLink: startLink(),
      unlink: unlink(),
      addBot,
      setBotToken,
      reconnectBot,
      removeBot,
      retryDelivery,
      openMiniApp,
      miniAppEnded,
    });
  }),
).pipe(Layer.provide(SecureRandom.layerWebCrypto));
