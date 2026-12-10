// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ProviderId } from "@j3-bots/contracts";
import { TurnOutcome } from "@j3-bots/engine-t3";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import type * as Statement from "effect/sql/Statement";
import type { EngineState } from "../engine/EngineState.ts";
import { json, Time } from "../persistence/columns.ts";
import { type LimitReset, limitReset, RememberedReset, rememberedOf } from "./limitReset.ts";
import { PRIORITY } from "./model.ts";

/** A provider at its usage limit, until its reset when that is known. */
export type ProviderLimit = LimitReset;

const LastOutcome = Schema.Struct({
  outcome_json: json(TurnOutcome),
  finished_at: Time,
  ...RememberedReset,
});

/**
 * Whether a provider is at its usage limit, which holds automated wakes until
 * its reset. The engine's status may say so; otherwise the turns the server
 * saw end on that provider, in any session of any bot, do: the newest one
 * that either completed or failed at the usage limit, when it failed with a
 * reset still ahead. Its reset is the one `limitReset` reads from the
 * provider's usage windows, which name the limit, or read from them before
 * and kept on the turn, else the one its failure carried. A turn that completed after it shows the limit lifted. A turn ran
 * on its session's provider, which never changes. The query's filter is the
 * one of the `turns_limit_outcomes` index, word for word, so the newest such
 * turns are read in order and the first match ends it. A provider with no
 * such turn of its own reads the whole index to learn so.
 */
export const providerLimit = (sql: SqlClient.SqlClient, engineState: EngineState["Service"]) => {
  const lastOutcome = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: LastOutcome,
    execute: (providerId) => sql`
      SELECT t.outcome_json, t.finished_at, t.limit_resets_at, t.limit_kind FROM turns t
      JOIN sessions s ON s.id = t.session_id
      WHERE s.provider_id = ${providerId} AND t.finished_at IS NOT NULL
        AND (json_extract(t.outcome_json, '$._tag') = 'completed'
          OR json_extract(t.outcome_json, '$.failure') = 'usage-limit')
      ORDER BY t.finished_at DESC
      LIMIT 1
    `,
  });

  return Effect.fn("providerLimit")(function* (
    providerId: ProviderId,
  ): Effect.fn.Return<Option.Option<ProviderLimit>> {
    const status = yield* engineState.current;
    const provider = status.providers.find((p) => p.id === providerId);
    if (provider?.status._tag === "limited") {
      return Option.some({ resetsAt: provider.status.resetsAt, limit: null });
    }
    const last = yield* lastOutcome(providerId).pipe(Effect.orDie);
    if (Option.isNone(last)) return Option.none();
    const { outcome_json: outcome, finished_at: failedAt } = last.value;
    if (outcome._tag !== "failed") return Option.none();
    const reset = limitReset(provider?.usage ?? [], {
      retryAt: outcome.retryAt,
      failedAt,
      remembered: rememberedOf(last.value),
    });
    if (reset.resetsAt === null) return Option.none();
    return DateTime.isGreaterThan(reset.resetsAt, yield* DateTime.now)
      ? Option.some(reset)
      : Option.none();
  });
};

/**
 * Whether a dispatch is automated work, which a usage limit holds until the
 * reset: it carries no word of the operator's, which would be its head wake
 * and is never held, and no bot's opening, which waits for its provider by a
 * rule of its own. The planner holds a wake by the same rule, and a start's
 * claim checks it again. `dispatchId` is often a caller's column, so the table
 * here has an alias no caller uses.
 */
export const automatedSql = (sql: SqlClient.SqlClient, dispatchId: Statement.Fragment) => sql`(
  NOT EXISTS (
    SELECT 1 FROM wakes au_wake
    WHERE au_wake.dispatch_id = ${dispatchId}
      AND (
        au_wake.priority = ${PRIORITY.user}
        OR json_extract(au_wake.payload_json, '$._tag') = 'first-run'
      )
  )
)`;
