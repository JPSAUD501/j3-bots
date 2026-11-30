// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  BotId,
  DeviceId,
  EntryId,
  Language,
  Sequence,
  TelegramAccountState,
  TelegramUsername,
} from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { Flag, Time, timeText } from "../../persistence/columns.ts";

// Telegram's tables (migrations 0084 and 0085), read and written in J3 Bots' terms.
// Every read and write is the server's own database: a failure is a defect.

/** An id Telegram gives: at most 52 significant bits, which a number holds exactly. */
const TelegramId = Schema.Int;

const HubRow = Schema.Struct({
  telegram_id: TelegramId,
  username: TelegramUsername,
  name: Schema.String,
  can_manage_bots: Flag,
  state: TelegramAccountState,
  next_update_id: Schema.Int,
});

const AccountRow = Schema.Struct({
  telegram_id: TelegramId,
  name: Schema.String,
  username: Schema.NullOr(TelegramUsername),
  language: Language,
  device_id: DeviceId,
  linked_at: Time,
});
export type AccountRow = typeof AccountRow.Type;

const BotRow = Schema.Struct({
  bot_id: BotId,
  telegram_id: TelegramId,
  username: TelegramUsername,
  managed: Flag,
  state: TelegramAccountState,
  blocked: Flag,
  next_update_id: Schema.Int,
  polled_at: Schema.NullOr(Time),
  delivered_seq: Sequence,
  profile_digest: Schema.NullOr(Schema.String),
});
export type BotRow = typeof BotRow.Type;

/** A change of a bot's Telegram conversation, whose entities are its entries. */
const PendingChange = Schema.Struct({ seq: Sequence, entity_id: EntryId });

const Mapped = Schema.Struct({
  part: Schema.Int,
  message_id: TelegramId,
  reaction: Schema.NullOr(Schema.String),
});

/** A Telegram bot's account as the store keeps how it is doing: the hub, or a bot's. */
export type Account = { readonly _tag: "hub" } | { readonly _tag: "bot"; readonly botId: BotId };

export const makeStore = (sql: SqlClient.SqlClient) => {
  const hubOf = SqlSchema.findOneOption({
    Request: Schema.Void,
    Result: HubRow,
    execute: () => sql`
      SELECT telegram_id, username, name, can_manage_bots, state, next_update_id
      FROM telegram_hub WHERE id = 1
    `,
  });
  // An account whose device was revoked is not linked: revoking is how the
  // person unlinks it from the apps' list of devices too.
  const accountOf = SqlSchema.findOneOption({
    Request: Schema.Void,
    Result: AccountRow,
    execute: () => sql`
      SELECT a.telegram_id, a.name, a.username, a.language, a.device_id, a.linked_at
      FROM telegram_account a JOIN devices d ON d.id = a.device_id
      WHERE a.id = 1 AND d.revoked_at IS NULL
    `,
  });
  const botColumns = sql.literal(`
    bot_id, telegram_id, username, managed, state, blocked, next_update_id, polled_at,
    delivered_seq, profile_digest
  `);
  const botsOf = SqlSchema.findAll({
    Request: Schema.Void,
    Result: BotRow,
    execute: () => sql`SELECT ${botColumns} FROM telegram_bots ORDER BY created_at, bot_id`,
  });
  const botOf = SqlSchema.findOneOption({
    Request: BotId,
    Result: BotRow,
    execute: (botId) => sql`SELECT ${botColumns} FROM telegram_bots WHERE bot_id = ${botId}`,
  });
  const creatingOf = SqlSchema.findOneOption({
    Request: Schema.Void,
    Result: Schema.Struct({ bot_id: BotId, expires_at: Time }),
    execute: () => sql`SELECT bot_id, expires_at FROM telegram_creating WHERE id = 1`,
  });
  const entryOfMessage = SqlSchema.findOneOption({
    Request: Schema.Struct({ botId: BotId, messageId: TelegramId }),
    Result: Schema.Struct({ entry_id: EntryId, part: Schema.Int }),
    execute: ({ botId, messageId }) => sql`
      SELECT entry_id, part FROM telegram_messages
      WHERE bot_id = ${botId} AND message_id = ${messageId}
    `,
  });
  const messagesOfEntry = SqlSchema.findAll({
    Request: EntryId,
    Result: Mapped,
    execute: (entryId) => sql`
      SELECT part, message_id, reaction FROM telegram_messages WHERE entry_id = ${entryId}
      ORDER BY part
    `,
  });
  const retries = SqlSchema.findAll({
    Request: BotId,
    Result: Schema.Struct({ entry_id: EntryId }),
    execute: (botId) => sql`
      SELECT entry_id FROM telegram_undelivered WHERE bot_id = ${botId} AND retry = 1
      ORDER BY failed_at
    `,
  });
  const pendingChanges = SqlSchema.findAll({
    Request: Schema.Struct({ scope: Schema.String, after: Sequence }),
    Result: PendingChange,
    execute: ({ scope, after }) => sql`
      SELECT seq, entity_id FROM changes WHERE scope = ${scope} AND seq > ${after}
      ORDER BY seq LIMIT 100
    `,
  });
  const pendingRevocations = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Schema.Struct({ telegram_id: TelegramId }),
    execute: () => sql`
      SELECT telegram_id FROM telegram_released WHERE revoke_pending = 1 ORDER BY telegram_id
    `,
  });
  const released = SqlSchema.findAll({
    Request: TelegramId,
    Result: Schema.Struct({ telegram_id: TelegramId }),
    execute: (telegramId) => sql`
      SELECT telegram_id FROM telegram_released WHERE telegram_id = ${telegramId}
    `,
  });
  const newestChange = SqlSchema.findOne({
    Request: Schema.Void,
    Result: Schema.Struct({ seq: Schema.NullOr(Sequence) }),
    execute: () => sql`SELECT MAX(seq) AS seq FROM changes`,
  });

  const now = DateTime.now.pipe(Effect.map(timeText));

  return {
    hub: hubOf(undefined).pipe(Effect.orDie),
    account: accountOf(undefined).pipe(Effect.orDie),
    bots: botsOf(undefined).pipe(Effect.orDie),
    bot: (botId: BotId) => botOf(botId).pipe(Effect.orDie),
    creating: creatingOf(undefined).pipe(Effect.orDie),
    entryOfMessage: (botId: BotId, messageId: number) =>
      entryOfMessage({ botId, messageId }).pipe(Effect.orDie),
    messagesOfEntry: (entryId: EntryId) => messagesOfEntry(entryId).pipe(Effect.orDie),
    /** The changes of `scope` after `after`, oldest first, a page at a time. */
    pendingChanges: (scope: string, after: Sequence) =>
      pendingChanges({ scope, after }).pipe(Effect.orDie),
    /** The Telegram ids of the managed bots J3 Bots let go of whose tokens are still to be revoked. */
    pendingRevocations: pendingRevocations(undefined).pipe(
      Effect.orDie,
      Effect.map((rows) => rows.map((row) => row.telegram_id)),
    ),
    /** Whether J3 Bots let go of the Telegram bot `telegramId`. */
    released: (telegramId: number) =>
      released(telegramId).pipe(
        Effect.orDie,
        Effect.map((rows) => rows.length > 0),
      ),
    /** Nothing is left to revoke of the released Telegram bot `telegramId`. */
    revoked: (telegramId: number) =>
      sql`UPDATE telegram_released SET revoke_pending = 0 WHERE telegram_id = ${telegramId}`.pipe(
        Effect.asVoid,
        Effect.orDie,
      ),
    /** The newest change: where a new Telegram bot starts delivering from. */
    newestChange: newestChange(undefined).pipe(
      Effect.orDie,
      Effect.map(({ seq }) => seq ?? Sequence.make(0)),
    ),
    /** Records which Telegram message is the `part` of `entryId`. */
    mapMessage: (input: {
      readonly entryId: EntryId;
      readonly part: number;
      readonly botId: BotId;
      readonly messageId: number;
    }) =>
      sql`
        INSERT INTO telegram_messages (entry_id, part, bot_id, message_id)
        VALUES (${input.entryId}, ${input.part}, ${input.botId}, ${input.messageId})
        ON CONFLICT DO NOTHING
      `.pipe(Effect.asVoid, Effect.orDie),
    /**
     * Whether Telegram refused a part of `entryId` for good, as delivering it
     * found: it is kept as undelivered, waiting for the person to ask again,
     * or forgotten once every part is there. Answers whether that changed: a
     * part refused again while it waits is no change, and it keeps the time it
     * was first refused.
     */
    setUndelivered: Effect.fn("TelegramStore.setUndelivered")(function* (
      botId: BotId,
      entryId: EntryId,
      refused: boolean,
    ) {
      const at = yield* now;
      const rows = refused
        ? yield* sql`
            INSERT INTO telegram_undelivered (entry_id, bot_id, retry, failed_at)
            VALUES (${entryId}, ${botId}, 0, ${at})
            ON CONFLICT (entry_id) DO UPDATE SET retry = 0, failed_at = excluded.failed_at
            WHERE telegram_undelivered.retry = 1
            RETURNING entry_id
          `
        : yield* sql`DELETE FROM telegram_undelivered WHERE entry_id = ${entryId} RETURNING entry_id`;
      return rows.length > 0;
    }, Effect.orDie),
    /** The person asked for `entryId` to be sent again; answers whether it was undelivered. */
    requestRetry: Effect.fn("TelegramStore.requestRetry")(function* (
      botId: BotId,
      entryId: EntryId,
    ) {
      const rows = yield* sql`
        UPDATE telegram_undelivered SET retry = 1
        WHERE entry_id = ${entryId} AND bot_id = ${botId} AND retry = 0
        RETURNING entry_id
      `;
      return rows.length > 0;
    }, Effect.orDie),
    /** The entries the person asked to be sent again, oldest refusal first. */
    retries: (botId: BotId) => retries(botId).pipe(Effect.orDie),
    /** The bot's reaction, as Telegram now shows it on an entry's message. */
    reacted: (entryId: EntryId, emoji: string | null) =>
      sql`
        UPDATE telegram_messages SET reaction = ${emoji} WHERE entry_id = ${entryId} AND part = 0
      `.pipe(Effect.asVoid, Effect.orDie),
    delivered: (botId: BotId, seq: Sequence) =>
      sql`
        UPDATE telegram_bots SET delivered_seq = MAX(delivered_seq, ${seq}) WHERE bot_id = ${botId}
      `.pipe(Effect.asVoid, Effect.orDie),
    /** The next update `account` reads. */
    setCursor: (account: Account, next: number) =>
      account._tag === "hub"
        ? sql`UPDATE telegram_hub SET next_update_id = ${next} WHERE id = 1`.pipe(
            Effect.asVoid,
            Effect.orDie,
          )
        : sql`
            UPDATE telegram_bots SET next_update_id = ${next} WHERE bot_id = ${account.botId}
          `.pipe(Effect.asVoid, Effect.orDie),
    /** Records how `account` is doing; answers whether that changed. */
    setState: Effect.fn("TelegramStore.setState")(function* (
      account: Account,
      state: TelegramAccountState,
    ) {
      const at = yield* now;
      const rows =
        account._tag === "hub"
          ? yield* sql`
                UPDATE telegram_hub SET state = ${state}, updated_at = ${at}
                WHERE id = 1 AND state <> ${state} RETURNING id
              `
          : yield* sql`
                UPDATE telegram_bots SET state = ${state}, updated_at = ${at}
                WHERE bot_id = ${account.botId} AND state <> ${state} RETURNING bot_id
              `;
      return rows.length > 0;
    }, Effect.orDie),
    /** Records whether the hub's Bot Management Mode is on; answers whether that changed. */
    setCanManageBots: Effect.fn("TelegramStore.setCanManageBots")(function* (on: boolean) {
      const rows = yield* sql`
          UPDATE telegram_hub SET can_manage_bots = ${on ? 1 : 0}, updated_at = ${yield* now}
          WHERE id = 1 AND can_manage_bots <> ${on ? 1 : 0} RETURNING id
        `;
      return rows.length > 0;
    }, Effect.orDie),
    /** Records whether the person blocked the bot's Telegram bot; answers whether that changed. */
    setBlocked: Effect.fn("TelegramStore.setBlocked")(function* (botId: BotId, blocked: boolean) {
      const at = yield* now;
      const rows = yield* sql`
          UPDATE telegram_bots SET blocked = ${blocked ? 1 : 0}, updated_at = ${at}
          WHERE bot_id = ${botId} AND blocked <> ${blocked ? 1 : 0} RETURNING bot_id
        `;
      return rows.length > 0;
    }, Effect.orDie),
    polled: Effect.fn("TelegramStore.polled")(function* (botId: BotId) {
      yield* sql`UPDATE telegram_bots SET polled_at = ${yield* now} WHERE bot_id = ${botId}`;
    }, Effect.orDie),
    setProfileDigest: (botId: BotId, digest: string) =>
      sql`UPDATE telegram_bots SET profile_digest = ${digest} WHERE bot_id = ${botId}`.pipe(
        Effect.asVoid,
        Effect.orDie,
      ),
    now,
  };
};
