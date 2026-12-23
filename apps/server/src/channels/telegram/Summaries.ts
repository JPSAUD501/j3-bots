// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  BotId,
  type Entry,
  EntryId,
  MAX_TELEGRAM_UNDELIVERED,
  TelegramAccountState,
  TelegramUsername,
} from "@j3-bots/contracts";
import * as Context from "effect/Context";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { Entries } from "../../entries/Entries.ts";
import { Flag } from "../../persistence/columns.ts";

/** A bot's Telegram conversation as its roster row shows it, its last entry not yet a preview. */
export interface TelegramConversationSummary {
  readonly username: TelegramUsername;
  readonly state: TelegramAccountState;
  readonly blocked: boolean;
  readonly unread: boolean;
  /** A card there waits for the person. */
  readonly waiting: boolean;
  /** The bot is answering there now. */
  readonly live: boolean;
  /** The bot's entries there of which Telegram refused a part for good, newest first. */
  readonly undelivered: ReadonlyArray<EntryId>;
  readonly last: Option.Option<Entry>;
  /** When the last message there was sent; null while there is none. */
  readonly lastMessageAt: DateTime.Utc | null;
}

const SummaryRow = Schema.Struct({
  bot_id: BotId,
  username: TelegramUsername,
  state: TelegramAccountState,
  blocked: Flag,
  waiting: Flag,
  live: Flag,
});

/**
 * What the roster shows of each bot's Telegram conversation, read apart from
 * the channel itself, which needs the whole turn machinery: the roster is
 * beneath it.
 */
export class TelegramSummaries extends Context.Service<
  TelegramSummaries,
  {
    /**
     * The Telegram conversation of each of the bots that has a Telegram bot,
     * by bot, read in a few queries however many bots there are.
     */
    readonly of: (
      botIds: ReadonlyArray<BotId>,
    ) => Effect.Effect<ReadonlyMap<BotId, TelegramConversationSummary>>;
  }
>()("@j3-bots/server/channels/telegram/Summaries/TelegramSummaries") {}

export const layer = Layer.effect(
  TelegramSummaries,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const entries = yield* Entries;

    const rows = SqlSchema.findAll({
      Request: Schema.Array(BotId),
      Result: SummaryRow,
      execute: (botIds) => sql`
        SELECT b.bot_id, b.username, b.state, b.blocked,
          EXISTS (
            SELECT 1 FROM entries e
            WHERE e.telegram_bot_id = b.bot_id AND e.kind IN ('question', 'approval')
              AND json_extract(e.body_json, '$.status._tag') = 'pending'
          ) AS waiting,
          EXISTS (
            SELECT 1 FROM turns t JOIN sessions s ON s.id = t.session_id
            WHERE s.bot_id = b.bot_id AND t.audience = 'telegram' AND t.finished_at IS NULL
          ) AS live
        FROM telegram_bots b WHERE ${sql.in("b.bot_id", botIds)}
      `,
    });

    // Each bot's newest, as many as a summary carries; the same failure
    // time, newest written first.
    const undelivered = SqlSchema.findAll({
      Request: Schema.Array(BotId),
      Result: Schema.Struct({ bot_id: BotId, entry_id: EntryId }),
      execute: (botIds) => sql`
        SELECT bot_id, entry_id FROM (
          SELECT bot_id, entry_id, failed_at, rowid AS written,
            ROW_NUMBER() OVER (PARTITION BY bot_id ORDER BY failed_at DESC, rowid DESC) AS place
          FROM telegram_undelivered WHERE ${sql.in("bot_id", botIds)} AND retry = 0
        )
        WHERE place <= ${MAX_TELEGRAM_UNDELIVERED}
        ORDER BY bot_id, failed_at DESC, written DESC
      `,
    });

    const of = Effect.fn("TelegramSummaries.of")(function* (botIds: ReadonlyArray<BotId>) {
      const found = new Map<BotId, TelegramConversationSummary>();
      if (botIds.length === 0) return found;
      const bots = yield* rows(botIds).pipe(Effect.orDie);
      if (bots.length === 0) return found;
      const summaries = yield* entries.summaries(
        bots.map((bot) => ({ _tag: "telegram", botId: bot.bot_id }) as const),
      );
      const refused = new Map<BotId, Array<EntryId>>();
      for (const row of yield* undelivered(bots.map((bot) => bot.bot_id)).pipe(Effect.orDie)) {
        const list = refused.get(row.bot_id);
        if (list === undefined) refused.set(row.bot_id, [row.entry_id]);
        else list.push(row.entry_id);
      }
      for (const [index, { bot_id, ...row }] of bots.entries()) {
        const summary = summaries[index];
        found.set(bot_id, {
          ...row,
          unread: summary?.unread ?? false,
          undelivered: refused.get(bot_id) ?? [],
          last: summary?.last ?? Option.none(),
          lastMessageAt: summary?.lastMessageAt ?? null,
        });
      }
      return found;
    });

    return TelegramSummaries.of({ of });
  }),
);
