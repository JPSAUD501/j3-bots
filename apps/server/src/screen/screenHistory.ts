// SPDX-License-Identifier: AGPL-3.0-or-later
import { BotId } from "@j3-bots/contracts";
import {
  renderScreenHistory,
  type ScreenHistory,
  screenHistoryFits,
  type ScreenRequestRead,
} from "@j3-bots/prompts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { Time } from "../persistence/columns.ts";
import type { SettingsStore } from "../settings/SettingsStore.ts";
import { longestFitting, operatorZone } from "../turns/envelopes.ts";
import { accountOf, ScreenEnd, ScreenSteps, wasOffered } from "./ScreenRecords.ts";

/** The longest account of one request a bot reads, in characters. */
const ACCOUNT_LENGTH = 10_000;

const RequestRow = Schema.Struct({
  asked: Schema.String,
  steps_json: ScreenSteps,
  ended: Schema.NullOr(ScreenEnd),
  started_at: Time,
  run_started_at: Time,
  run_ended_at: Schema.NullOr(Time),
});

/**
 * `read_screen_runs` (decision 0192): a bot reads what it was asked on a
 * person's screen and what it did there, the newest requests that fit within
 * `SCREEN_HISTORY_LIMIT`.
 */
export const screenHistory = (services: {
  readonly sql: SqlClient.SqlClient;
  readonly settings: SettingsStore["Service"];
}) => {
  const { sql, settings } = services;
  const newest = SqlSchema.findAll({
    Request: Schema.Struct({ botId: BotId, count: Schema.Int, skip: Schema.Int }),
    Result: RequestRow,
    execute: ({ botId, count, skip }) => sql`
      SELECT requests.asked, requests.steps_json, requests.ended, requests.started_at,
        json_extract(entries.body_json, '$.startedAt') AS run_started_at,
        json_extract(entries.body_json, '$.status.at') AS run_ended_at
      FROM screen_requests AS requests JOIN entries ON entries.id = requests.entry_id
      WHERE entries.conversation_bot_id = ${botId}
      ORDER BY requests.seq DESC LIMIT ${count} OFFSET ${skip}
    `,
  });

  return Effect.fn("screenHistory")(function* (
    botId: BotId,
    { count, skip }: { readonly count: number; readonly skip: number },
  ) {
    // One more tells whether there are any before them.
    const rows = yield* newest({ botId, count: count + 1, skip }).pipe(Effect.orDie);
    const requests = rows.slice(0, count).map((row): ScreenRequestRead => ({
      run: { startedAt: row.run_started_at, endedAt: row.run_ended_at },
      at: row.started_at,
      asked: row.asked,
      offered: wasOffered(row.steps_json),
      text: accountOf(row.steps_json, ACCOUNT_LENGTH),
      ended: row.ended ?? "working",
    }));
    const base = {
      at: yield* DateTime.now,
      timeZone: yield* operatorZone(settings),
      skipped: skip,
    };
    const historyOf = (shown: number): ScreenHistory => ({
      ...base,
      requests: requests.slice(0, shown).reverse(),
      more: shown < rows.length,
    });
    const shown =
      requests.length === 0
        ? 0
        : longestFitting(requests.length, (many) => screenHistoryFits(historyOf(many)));
    return yield* renderScreenHistory(historyOf(shown)).pipe(
      Effect.provide(SecureRandom.layerWebCrypto),
    );
  });
};
