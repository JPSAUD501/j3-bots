// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type BotId,
  type Entry,
  EntryId,
  MAX_TELEGRAM_UNDELIVERED,
  TelegramAccountState,
  TelegramUsername,
} from "@j3-bots/contracts";
import * as Context from "effect/Context";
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
}

const SummaryRow = Schema.Struct({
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
    /** The bot's Telegram conversation, while it has a Telegram bot; none otherwise. */
    readonly of: (botId: BotId) => Effect.Effect<Option.Option<TelegramConversationSummary>>;
  }
>()("@j3-bots/server/channels/telegram/Summaries/TelegramSummaries") {}

export const layer = Layer.effect(
  TelegramSummaries,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const entries = yield* Entries;

    const row = SqlSchema.findOneOption({
      Request: Schema.String,
      Result: SummaryRow,
      execute: (botId) => sql`
        SELECT b.username, b.state, b.blocked,
          EXISTS (
            SELECT 1 FROM entries e
            WHERE e.telegram_bot_id = b.bot_id AND e.kind IN ('question', 'approval')
              AND json_extract(e.body_json, '$.status._tag') = 'pending'
          ) AS waiting,
          EXISTS (
            SELECT 1 FROM turns t JOIN sessions s ON s.id = t.session_id
            WHERE s.bot_id = b.bot_id AND t.audience = 'telegram' AND t.finished_at IS NULL
          ) AS live
        FROM telegram_bots b WHERE b.bot_id = ${botId}
      `,
    });

    const undelivered = SqlSchema.findAll({
      Request: Schema.String,
      Result: Schema.Struct({ entry_id: EntryId }),
      execute: (botId) => sql`
        SELECT entry_id FROM telegram_undelivered WHERE bot_id = ${botId} AND retry = 0
        ORDER BY failed_at DESC LIMIT ${MAX_TELEGRAM_UNDELIVERED}
      `,
    });

    const of = Effect.fn("TelegramSummaries.of")(function* (botId: BotId) {
      const found = yield* row(botId).pipe(Effect.orDie);
      if (Option.isNone(found)) return Option.none<TelegramConversationSummary>();
      const { last, unread } = yield* entries.summary({ _tag: "telegram", botId });
      const refused = yield* undelivered(botId).pipe(Effect.orDie);
      return Option.some<TelegramConversationSummary>({
        ...found.value,
        unread,
        undelivered: refused.map((each) => each.entry_id),
        last,
      });
    });

    return TelegramSummaries.of({ of });
  }),
);
