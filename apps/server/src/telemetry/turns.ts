// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type BotId,
  EffortLevel,
  type FailureClass,
  ModelId,
  ProviderId,
  RoutineTrigger,
  type TelemetryEvent,
  type TelemetryMillis,
  telemetryMillis,
  type TelemetryTurnOutcome,
} from "@j3-bots/contracts";
import type { TurnId, TurnOutcome } from "@j3-bots/engine-t3";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import type { EngineState } from "../engine/EngineState.ts";
import { json, Time } from "../persistence/columns.ts";
import type { DispatchRow, WakeRow } from "../turns/Ledger.ts";
import { PRIORITY, type SessionRowId } from "../turns/model.ts";
import { effortOf, harnessOf, modelOf, originOf, type WokenBy } from "./events.ts";

const BotRow = Schema.Struct({
  provider_id: ProviderId,
  model_id: ModelId,
  effort: Schema.NullOr(EffortLevel),
});

const TriggerRow = Schema.Struct({ trigger_json: json(RoutineTrigger) });

const outcomeOf = (
  outcome: TurnOutcome,
): { readonly outcome: TelemetryTurnOutcome; readonly failure: FailureClass | null } => {
  switch (outcome._tag) {
    case "completed":
      return { outcome: "completed", failure: null };
    case "interrupted":
    case "cancelled":
      return { outcome: "stopped", failure: null };
    case "failed":
      return { outcome: "failed", failure: outcome.failure };
  }
};

const FirstWord = Schema.Struct({ at: Schema.NullOr(Time) });
const Waited = Schema.Struct({ waited: Schema.BooleanFromBit });

/** The time between two moments, or null when either is not known. */
const between = (
  from: DateTime.Utc | null | undefined,
  to: DateTime.Utc | null | undefined,
): TelemetryMillis | null =>
  from === null || from === undefined || to === null || to === undefined
    ? null
    : telemetryMillis(DateTime.toEpochMillis(to) - DateTime.toEpochMillis(from));

/**
 * The `turn.finished` event of a bot's turn that ended: its harness, its
 * model and effort as the bot has them, where it came from by the wakes it
 * carried, how it ended, how long it ran, and where the wait for its first
 * word went. None for a bot that is gone.
 */
export const turnFinishedEvent = (
  sql: SqlClient.SqlClient,
  engineState: EngineState["Service"],
) => {
  const bot = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: BotRow,
    execute: (botId) => sql`SELECT provider_id, model_id, effort FROM bots WHERE id = ${botId}`,
  });
  const trigger = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: TriggerRow,
    execute: (routineId) => sql`SELECT trigger_json FROM routines WHERE id = ${routineId}`,
  });
  const firstWord = SqlSchema.findOne({
    Request: Schema.Struct({ sessionId: Schema.String, turnId: Schema.String }),
    Result: FirstWord,
    execute: ({ sessionId, turnId }) => sql`
      SELECT MIN(created_at) AS at FROM tool_calls
      WHERE session_id = ${sessionId} AND engine_turn_id = ${turnId} AND tool = 'say'
    `,
  });
  const waitedForTurn = SqlSchema.findOne({
    Request: Schema.Struct({
      sessionId: Schema.String,
      turnId: Schema.String,
      wokenAt: Time,
      sentAt: Time,
    }),
    Result: Waited,
    execute: ({ sessionId, turnId, wokenAt, sentAt }) => sql`
      SELECT EXISTS (
        SELECT 1 FROM turns
        WHERE session_id = ${sessionId} AND engine_turn_id <> ${turnId}
          AND started_at < ${sentAt} AND finished_at > ${wokenAt}
      ) AS waited
    `,
  });
  /**
   * Where the wait went. Only a turn its own dispatch started has a wait to
   * tell: a message steered into a running turn, or a turn the harness began
   * itself, joined something already under way, and one that continues a turn
   * a usage limit cut short would tell the limit's whole length. Its dispatch
   * is the first turn's, whose outcome it then holds.
   */
  const waits = Effect.fnUntraced(function* (input: {
    readonly sessionId: SessionRowId;
    readonly turnId: TurnId;
    readonly dispatch: DispatchRow | null;
    readonly startedAt: DateTime.Utc;
    readonly wakes: ReadonlyArray<WakeRow>;
  }) {
    const { sessionId, turnId, dispatch, startedAt } = input;
    const spokeAt = (yield* firstWord({ sessionId, turnId })).at;
    const firstWordMs = between(startedAt, spokeAt);
    if (dispatch === null || dispatch.delivery !== "start" || dispatch.outcome_json !== null) {
      return { queueMs: null, startMs: null, firstWordMs, wakeToWordMs: null };
    }
    const wokenAt = input.wakes
      .filter((wake) => wake.priority === PRIORITY.user)
      .map((wake) => wake.created_at)
      .reduce<DateTime.Utc | null>(
        (first, at) => (first === null ? at : DateTime.min(first, at)),
        null,
      );
    const sentAt = dispatch.created_at;
    const behindTurn =
      wokenAt !== null && (yield* waitedForTurn({ sessionId, turnId, wokenAt, sentAt })).waited;
    const wokenFree = behindTurn ? null : wokenAt;
    return {
      queueMs: between(wokenFree, sentAt),
      startMs: dispatch.disposition === "queued" ? null : between(sentAt, startedAt),
      firstWordMs,
      wakeToWordMs: between(wokenFree, spokeAt),
    };
  });
  return Effect.fn("telemetry.turnFinishedEvent")(function* (input: {
    readonly botId: BotId;
    readonly sessionId: SessionRowId;
    readonly turnId: TurnId;
    /** What started it; null for a turn the harness began itself. */
    readonly dispatch: DispatchRow | null;
    readonly startedAt: DateTime.Utc;
    readonly finishedAt: DateTime.Utc;
    readonly outcome: TurnOutcome;
    readonly wakes: ReadonlyArray<WakeRow>;
  }) {
    const row = yield* bot(input.botId);
    if (Option.isNone(row)) return Option.none<TelemetryEvent>();
    const status = yield* engineState.current;
    const woken = yield* Effect.forEach(input.wakes, (wake) =>
      wake.payload_json._tag === "routine"
        ? trigger(wake.payload_json.routineId).pipe(
            Effect.map((found): WokenBy => ({
              kind: wake.kind,
              trigger: Option.match(found, {
                onNone: () => null,
                onSome: (each) => each.trigger_json._tag,
              }),
            })),
          )
        : Effect.succeed<WokenBy>({ kind: wake.kind, trigger: null }),
    );
    const millis =
      DateTime.toEpochMillis(input.finishedAt) - DateTime.toEpochMillis(input.startedAt);
    return Option.some<TelemetryEvent>({
      event: "turn.finished",
      properties: {
        harness: harnessOf(status, row.value.provider_id),
        model: modelOf(status, { providerId: row.value.provider_id, modelId: row.value.model_id }),
        effort: effortOf(row.value.effort),
        origin: originOf(woken),
        ...outcomeOf(input.outcome),
        durationSeconds: Math.max(0, Math.round(millis / 1000)),
        ...(yield* waits(input)),
      },
    });
  }, Effect.orDie);
};
