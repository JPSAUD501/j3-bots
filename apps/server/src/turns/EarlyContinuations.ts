// SPDX-License-Identifier: AGPL-3.0-or-later
import { Engine, SessionId, TurnId, TurnOutcome } from "@j3-bots/engine-t3";
import { BotId, ProviderId } from "@j3-bots/contracts";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { EngineState } from "../engine/EngineState.ts";
import { Entries } from "../entries/Entries.ts";
import { ChangeLog } from "../persistence/ChangeLog.ts";
import { json, Time, timeText } from "../persistence/columns.ts";
import { transactional } from "../persistence/transaction.ts";
import { Ledger } from "./Ledger.ts";
import {
  limitReset,
  RememberedReset,
  rememberedOf,
  sameReset,
  type SpentReset,
  spentReset,
} from "./limitReset.ts";
import { LittleOnes } from "./LittleOnes.ts";
import { DispatchRowId, SessionRowId } from "./model.ts";
import { Observer } from "./Observer.ts";
import { Readiness } from "./Readiness.ts";
import { type Pass, onePassAtATime, passOutcome, reconcile } from "./reconciler.ts";
import { SessionGate } from "./SessionGate.ts";
import { sessionLoss } from "./sessionRecords.ts";
import { Signals } from "./Signals.ts";
import { WorkSteps } from "./WorkSteps.ts";

/** A dispatch whose turn waits on the engine's continuation, with what its reset is read from. */
const Waiting = Schema.Struct({
  id: DispatchRowId,
  session_id: SessionRowId,
  bot_id: BotId,
  engine_session_id: SessionId,
  provider_id: ProviderId,
  engine_turn_id: TurnId,
  continuation_resumes_at: Time,
  outcome_json: json(TurnOutcome),
  finished_at: Time,
  ...RememberedReset,
});
type Waiting = typeof Waiting.Type;

/** How one dispatch's step in a pass went. */
type Step = "done" | "deferred" | "unavailable";

/**
 * Continues a turn that ended at a usage limit when the limit lifts, if that
 * is before the reset the engine armed its own continuation for
 * (`docs/architecture/server.md`, Continuations). The engine arms it at the
 * reset the provider's error carried, which can be weeks after usage comes
 * back (`limitReset`); the server reads the reset from the provider's usage
 * windows, and at that time asks the engine to continue the turn now
 * (`Engine.continueAfterLimit`). The engine's own continuation then never
 * runs, since it resumes only the session's latest turn; the dispatch follows
 * the new turn as it follows the engine's (`Observer`). A refusal is recorded
 * on the dispatch, and the engine's own continuation stands.
 *
 * A reconciler over the dispatches that wait on a continuation: through the
 * session's gate, after the session's events are caught up, so a
 * continuation the engine started meanwhile is applied before the dispatch
 * is read. Nothing is sent while a Stop of the session is unsettled, nor
 * while the session waits to be brought to its bot's settings, as for any
 * send. The request is keyed by the turn: a resend after a lost reply is
 * applied once.
 */
export class EarlyContinuations extends Context.Service<
  EarlyContinuations,
  {
    /** One pass over the dispatches that wait on a continuation. */
    readonly continuePending: Effect.Effect<void>;
    /** The worker, for as long as the scope lives. */
    readonly run: Effect.Effect<never>;
  }
>()("@j3-bots/server/turns/EarlyContinuations") {}

export const layer = Layer.effect(
  EarlyContinuations,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const transaction = transactional(sql);
    const engine = yield* Engine;
    const engineState = yield* EngineState;
    const observer = yield* Observer;
    const gate = yield* SessionGate;
    const signals = yield* Signals;
    const readiness = yield* Readiness;
    const ledger = yield* Ledger;
    const changes = yield* ChangeLog;
    const { sessionLost } = sessionLoss(
      sql,
      yield* Entries,
      ledger,
      yield* WorkSteps,
      yield* LittleOnes,
      signals,
    );

    const waiting = sql`
      d.status = 'delivered' AND d.continuation_resumes_at IS NOT NULL
        AND d.early_continuation_refused = 0
        AND s.lost_at IS NULL AND s.retired_at IS NULL AND s.engine_session_id IS NOT NULL
        AND s.settings_pending = 0
        AND NOT EXISTS (
          SELECT 1 FROM stop_targets st WHERE st.session_id = s.id AND st.stopped_at IS NULL
        )
    `;
    const COLUMNS = `
      d.id, d.session_id, s.bot_id, s.engine_session_id, s.provider_id, d.engine_turn_id,
      d.continuation_resumes_at, d.outcome_json, t.finished_at, t.limit_resets_at, t.limit_kind
    `;
    const FROM = `
      dispatches d JOIN sessions s ON s.id = d.session_id
      JOIN turns t ON t.session_id = d.session_id AND t.engine_turn_id = d.engine_turn_id
    `;

    const allWaiting = SqlSchema.findAll({
      Request: Schema.Void,
      Result: Waiting,
      execute: () => sql`
        SELECT ${sql.literal(COLUMNS)} FROM ${sql.literal(FROM)}
        WHERE ${waiting} AND t.finished_at IS NOT NULL
        ORDER BY d.rowid
      `,
    })(undefined).pipe(Effect.orDie);

    /** The dispatch as it stands, if it still waits on the same turn's continuation. */
    const stillWaiting = SqlSchema.findOneOption({
      Request: Schema.Struct({ id: DispatchRowId, turnId: TurnId }),
      Result: Waiting,
      execute: ({ id, turnId }) => sql`
        SELECT ${sql.literal(COLUMNS)} FROM ${sql.literal(FROM)}
        WHERE d.id = ${id} AND d.engine_turn_id = ${turnId} AND ${waiting}
          AND t.finished_at IS NOT NULL
      `,
    });

    /** Keeps on the turn the reset its provider's windows gave for its limit. */
    const remember = (row: Waiting, reset: SpentReset) =>
      sql`
        UPDATE turns SET limit_resets_at = ${timeText(reset.resetsAt)}, limit_kind = ${reset.limit}
        WHERE session_id = ${row.session_id} AND engine_turn_id = ${row.engine_turn_id}
      `.pipe(Effect.asVoid, Effect.orDie);

    /**
     * When the server continues the dispatch's turn: the reset `limitReset`
     * reads, when it is known and comes before the engine's own; null when
     * the engine's comes first or at the same time. A reset the windows give
     * now is kept on the turn, for when they no longer show it.
     */
    const earlyAt = Effect.fn("EarlyContinuations.earlyAt")(function* (row: Waiting) {
      const outcome = row.outcome_json;
      if (outcome._tag !== "failed") return null;
      const status = yield* engineState.current;
      const usage = status.providers.find((provider) => provider.id === row.provider_id)?.usage;
      const remembered = rememberedOf(row);
      const read = spentReset(usage ?? [], row.finished_at);
      if (read !== null && !sameReset(read, remembered)) yield* remember(row, read);
      const { resetsAt } = limitReset(usage ?? [], {
        retryAt: outcome.retryAt,
        failedAt: row.finished_at,
        remembered,
      });
      return resetsAt !== null && DateTime.isLessThan(resetsAt, row.continuation_resumes_at)
        ? resetsAt
        : null;
    });

    /** One request, read again and recorded inside the gate. */
    const continueInGate = Effect.fn("EarlyContinuations.continueInGate")(function* (
      row: Waiting,
    ): Effect.fn.Return<Step> {
      const found = yield* stillWaiting({ id: row.id, turnId: row.engine_turn_id }).pipe(
        Effect.orDie,
      );
      if (Option.isNone(found)) return "done";
      const at = yield* earlyAt(found.value);
      if (at === null || DateTime.isGreaterThan(at, yield* DateTime.now)) return "done";
      return yield* engine
        .continueAfterLimit({ sessionId: row.engine_session_id, turnId: row.engine_turn_id })
        .pipe(
          Effect.flatMap((answer) =>
            answer === "refused"
              ? // The bot's state shows the engine's reset again.
                transaction(
                  ledger
                    .refuseEarlyContinuation(row.id, row.engine_turn_id)
                    .pipe(Effect.andThen(changes.touch({ _tag: "bot", botId: row.bot_id }))),
                )
              : // The continuation's turn reaches the dispatch through the events.
                Effect.void,
          ),
          Effect.as<Step>("done"),
          Effect.catchTags({
            SessionNotFound: () =>
              transaction(sessionLost(row.session_id)).pipe(Effect.as<Step>("done")),
            EngineIndeterminate: () => Effect.succeed<Step>("deferred"),
            EngineUnavailable: () => Effect.succeed<Step>("unavailable"),
            EngineIncompatible: () => Effect.succeed<Step>("unavailable"),
          }),
        );
    });

    /** Caught up, then asked in the gate. */
    const continueOne = Effect.fn("EarlyContinuations.continueOne")(function* (
      row: Waiting,
    ): Effect.fn.Return<Step> {
      yield* observer.watch(row.session_id);
      if (!(yield* observer.ready(row.session_id))) return "deferred";
      const caughtUp = yield* observer.synchronize(row.session_id, row.engine_session_id).pipe(
        Effect.as("synced" as const),
        Effect.catchTags({
          SessionNotFound: () =>
            transaction(sessionLost(row.session_id)).pipe(Effect.as("lost" as const)),
          NotObserved: () => Effect.succeed("deferred" as const),
          EngineIndeterminate: () => Effect.succeed("deferred" as const),
          EngineUnavailable: () => Effect.succeed("deferred" as const),
          EngineIncompatible: () => Effect.succeed("unavailable" as const),
        }),
      );
      if (caughtUp === "unavailable" || caughtUp === "deferred") return caughtUp;
      if (caughtUp === "lost") return "done";
      return yield* gate.run(row.session_id)(continueInGate(row));
    });

    /** One dispatch at a time: a defect is logged and that one is tried again later. */
    const supervised = (row: Waiting) =>
      continueOne(row).pipe(
        Effect.catchCauseIf(
          (cause) => !Cause.hasInterruptsOnly(cause),
          (cause) =>
            Effect.logError(
              "A turn could not be continued at its usage limit's reset; it is tried again later",
              cause,
            ).pipe(Effect.as<Step>("deferred")),
        ),
      );

    const pass: Effect.Effect<Pass> = yield* onePassAtATime(
      Effect.gen(function* () {
        const outcome = passOutcome();
        for (const row of yield* allWaiting) {
          const at = yield* earlyAt(row);
          if (at === null) continue;
          if (DateTime.isGreaterThan(at, yield* DateTime.now)) {
            outcome.until(at);
            continue;
          }
          const step = yield* supervised(row);
          if (step === "unavailable") return { _tag: "unavailable" } as const;
          if (step === "deferred") outcome.defer();
        }
        return outcome.done();
      }).pipe(Effect.withSpan("EarlyContinuations.continuePending")),
    );

    return EarlyContinuations.of({
      continuePending: Effect.asVoid(pass),
      run: reconcile({
        name: "The early continuer",
        pass,
        signal: signals.continuations,
        readiness,
      }),
    });
  }),
);
