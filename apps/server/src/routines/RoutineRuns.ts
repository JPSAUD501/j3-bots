// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- A comparison whose time does not depend on where two values differ comes only from node:crypto.
import * as NodeCrypto from "node:crypto";
import {
  BotId,
  NotFound,
  RateLimited,
  type RoutineAnswer,
  RoutineId,
  RoutineRun,
  RoutineRunId,
  RoutineStep,
  RoutineTrigger,
} from "@j3-bots/contracts";
import { TurnOutcome } from "@j3-bots/engine-t3";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { Entries } from "../entries/Entries.ts";
import { Ids } from "../Ids.ts";
import { ChangeLog } from "../persistence/ChangeLog.ts";
import { Flag, json, Time, timeText } from "../persistence/columns.ts";
import { transactional } from "../persistence/transaction.ts";
import {
  conversation,
  DispatchSeq,
  DispatchStatus,
  TurnsInvariant,
  WakeFailure,
  WakeStatus,
} from "../turns/model.ts";
import { Signals } from "../turns/Signals.ts";
import { stopTargets } from "../turns/stopTargets.ts";
import { Wakes } from "../turns/Wakes.ts";
import {
  type AnswerOutcome,
  runCards,
  runSteps,
  type StepOutcome,
  type StepReport,
} from "./runSteps.ts";
import { isLate, runView } from "./runView.ts";
import { Telemetry } from "../telemetry/Telemetry.ts";

/** How many settled runs each routine keeps, newest first, beside the one still going. */
export const RUN_HISTORY = 100;

/**
 * How many times a run is tried at most. An attempt that fails before the bot
 * says anything (the engine could not open its session or lost it, its turn
 * failed, also before it started, or was interrupted by something other than
 * the operator) is tried again. One whose envelope the engine refused is not:
 * the next would be too.
 */
export const RUN_ATTEMPTS = 3;

/**
 * How long a run waits after its `n`th attempt failed before the next one
 * starts: 2 minutes, then 4. Long enough for a provider's passing error or an
 * engine restart to clear; a provider at its usage limit holds the attempt
 * until the reset anyway.
 */
export const retryDelay = (n: number): Duration.Duration => Duration.minutes(2 ** n);

const dayIn = (at: DateTime.Utc, zone: DateTime.TimeZone) => {
  const parts = DateTime.toParts(DateTime.setZone(at, zone));
  return `${parts.year}-${parts.month}-${parts.day}`;
};

/**
 * The due time a run's envelope gives the bot, which reads the instruction's
 * dates against it: when the run is late, and when it was due on another day
 * than `at` in the operator's zone, however little before. A run due at 23:59
 * that starts at 00:00 still does the work of the day before.
 */
export const dueToTell = (
  due: DateTime.Utc,
  at: DateTime.Utc,
  zone: DateTime.TimeZone,
): DateTime.Utc | null => (isLate(due, at) || dayIn(due, zone) !== dayIn(at, zone) ? due : null);

/**
 * How many runs, skipped ones included, a routine's webhook may record in a
 * minute, and an event routine's events start. A caller past it is told when
 * to try again, and nothing is recorded; events wait.
 */
export const WEBHOOK_RUNS_PER_MINUTE = 10;

const RoutineRow = Schema.Struct({
  id: RoutineId,
  bot_id: BotId,
  trigger_json: json(RoutineTrigger),
  enabled: Flag,
  webhook_secret: Schema.NullOr(Schema.String),
  steps_json: Schema.NullOr(json(Schema.Array(RoutineStep))),
});

const RunStatus = RoutineRun.fields.status;

const encodeSteps = Schema.encodeEffect(json(Schema.Array(RoutineStep)));
const encodeFiles = Schema.encodeEffect(json(Schema.Array(Schema.String)));

/** What settling a run needs of its row, also when the rest of it cannot be read. */
const Identified = Schema.Struct({
  id: RoutineRunId,
  routine_id: RoutineId,
  bot_id: BotId,
});

const Ended = Schema.Struct({
  ...Identified.fields,
  /** The bot the attempt's wake is for: the routine's own, or its step's. */
  wake_bot_id: BotId,
  /** The position of a run with several steps; null for a one-step routine's run. */
  step: Schema.NullOr(Schema.Int),
  wake_id: Schema.NullOr(Schema.String),
  attempts: Schema.Int,
  wake_status: Schema.NullOr(WakeStatus),
  wake_failure: Schema.NullOr(WakeFailure),
  wake_updated_at: Schema.NullOr(Time),
  dispatch_seq: Schema.NullOr(DispatchSeq),
  dispatch_status: Schema.NullOr(DispatchStatus),
  outcome_json: Schema.NullOr(json(TurnOutcome)),
  spoke: Flag,
});
type Ended = typeof Ended.Type;

/** What becomes of a run whose attempt's wake ended. */
type Settlement =
  | { readonly _tag: "settled"; readonly status: "delivered" | "silent" | "failed" }
  /** The attempt failed before the bot said anything: tried again, while attempts are left. */
  | { readonly _tag: "attempt-failed" }
  /** Its turn is still going: a `say` with `done` finished its wake early. */
  | { readonly _tag: "going" };

/** A dispatch the engine may still be working on. */
const OPEN_DISPATCH: ReadonlyArray<DispatchStatus> = ["intended", "accepted", "delivered"];

/** The engine took the dispatch, and its turn ended before it started. */
const endedBeforeStart = (run: Ended) =>
  run.dispatch_status === "dropped" && run.outcome_json !== null;

const settlementOf = (run: Ended): Settlement => {
  // What the bot said reached the operator: the run delivered, whatever came after.
  if (run.spoke) return { _tag: "settled", status: "delivered" };
  switch (run.wake_status) {
    case null:
    case "cancelled":
      // A Stop of the bot, or the routine's deletion, ended it.
      return { _tag: "settled", status: "failed" };
    case "failed":
      // The engine refused its envelope, or the runner found it too long to
      // send: the next attempt would fare no better. A turn the engine took
      // and ended before it started, a provider's passing failure say, keeps
      // its outcome on the dropped dispatch, and is tried again.
      return run.wake_failure === "rejected" && !endedBeforeStart(run)
        ? { _tag: "settled", status: "failed" }
        : { _tag: "attempt-failed" };
    case "finished":
      if (run.dispatch_status !== null && OPEN_DISPATCH.includes(run.dispatch_status)) {
        return { _tag: "going" };
      }
      return run.outcome_json?._tag === "completed"
        ? { _tag: "settled", status: "silent" }
        : { _tag: "attempt-failed" };
    case "pending":
    case "dispatched":
      return { _tag: "going" };
  }
};

/** A run as a webhook caller is told of it. */
export interface RunReceipt {
  readonly runId: RoutineRunId;
  readonly status: typeof RunStatus.Type;
  /** The request repeated the `Idempotency-Key` of an earlier one, which recorded this run. */
  readonly replayed: boolean;
}

/**
 * Whether a run of a routine its server watches for started for what it was
 * given: `busy` while its previous run is still going, which it waits for;
 * `limited` past its runs per minute, until `until`.
 */
export type TriggeredRunStart =
  | { readonly _tag: "started"; readonly runId: RoutineRunId }
  | { readonly _tag: "busy" }
  | { readonly _tag: "limited"; readonly until: DateTime.Utc };

/**
 * Why a webhook request was not taken: no routine with that address
 * (`unknown`, also for a wrong secret, so a caller learns nothing about which
 * routines exist), or a paused routine.
 */
export class WebhookRefused extends Schema.TaggedError<WebhookRefused>()("WebhookRefused", {
  reason: Schema.Literals(["unknown", "paused"]),
}) {}

/**
 * A routine's runs (`docs/architecture/server.md`, Routines): each one is
 * recorded with the wake that runs it, in one transaction, so a run exists
 * exactly when its wake does. A run that comes due while the routine's
 * previous run is still going is recorded as skipped, with no wake.
 *
 * A run's wake waits for a side session of its own: the dispatcher never
 * plans a routine's wake into the bot's main session. The routine runner
 * (`RoutineRunner.ts`) opens that session and dispatches the wake into it,
 * and what the run says is tagged with its wake (`turns/routineSpeech.ts`).
 * A run settles from its attempt's wake and that wake's dispatch: as
 * `delivered` once the bot said something; as `silent` when its turn
 * completed without a word; as `failed` when a Stop of the bot or the
 * routine's deletion ended it, or the engine refused its envelope. Another
 * attempt that failed before the bot said anything is tried again, after a
 * delay and up to `RUN_ATTEMPTS` attempts, with a new wake; the last one's
 * failure fails the run.
 */
export class RoutineRuns extends Context.Service<
  RoutineRuns,
  {
    /**
     * Records the run of a routine that came due at `dueAt`, in the caller's
     * transaction, which also moves the routine on to its next run.
     */
    readonly due: (routine: {
      readonly id: RoutineId;
      readonly botId: BotId;
      readonly dueAt: DateTime.Utc;
    }) => Effect.Effect<RunReceipt>;
    /** Runs the routine now at the operator's request, as a test: also a paused one. */
    readonly runNow: (routineId: RoutineId) => Effect.Effect<RunReceipt, NotFound>;
    /**
     * Whether a webhook call names a webhook, checked before anything else of
     * the call is read: `unknown` for a routine that does not exist, has
     * another trigger or another secret. The secrets' digests are compared in
     * time that does not depend on where they differ.
     */
    readonly admitWebhook: (input: {
      readonly routineId: string;
      readonly secret: string;
    }) => Effect.Effect<void, WebhookRefused>;
    /**
     * A call of a routine's webhook, once admitted. The address is checked
     * again, in the transaction that records the run, against a routine
     * deleted or given a new secret since. `body` reaches the bot as data. A
     * `requestKey` already recorded for the routine records nothing and
     * answers the run it recorded.
     */
    readonly webhook: (input: {
      readonly routineId: string;
      readonly secret: string;
      readonly body: string;
      readonly requestKey: string | null;
    }) => Effect.Effect<RunReceipt, WebhookRefused | RateLimited>;
    /**
     * Starts a run of a routine its server watches for, `body` its trigger
     * data: the events that arrived on a connector, the change a page watch
     * saw, or the files that arrived in a folder, named in `files`. In the
     * caller's transaction; never a skipped one, as what
     * arrives while a run goes on waits to run after it; and within the
     * routine's runs per minute, as a webhook's are.
     */
    readonly triggered: (
      routine: { readonly id: RoutineId; readonly botId: BotId },
      body: string,
      files?: ReadonlyArray<string>,
    ) => Effect.Effect<TriggeredRunStart>;
    /**
     * Settles every run whose attempt ended, or records its next attempt, in
     * the caller's transaction.
     */
    readonly settle: Effect.Effect<void>;
    /**
     * Applies the deadline of every yes it has come for, in the caller's
     * transaction, and returns the earliest deadline still to come.
     */
    readonly expire: Effect.Effect<Option.Option<DateTime.Utc>>;
    /**
     * Records what a step's bot reported for the attempt of `wakeId`, in the
     * caller's transaction: false when the step has its report already, or
     * the wake is not its step's current attempt.
     */
    readonly report: (input: {
      readonly runId: RoutineRunId;
      readonly wakeId: string;
      readonly report: StepReport;
    }) => Effect.Effect<boolean>;
    /** The operator's answer to the yes a run waits for, in the caller's transaction. */
    readonly answer: (input: {
      readonly runId: RoutineRunId;
      /** The yes the operator saw; null from a client that does not say. */
      readonly step: number | null;
      readonly choice: RoutineAnswer["choice"];
      readonly note: string | null;
    }) => Effect.Effect<AnswerOutcome>;
    /** Try again of a failed run, in the caller's transaction: false when it is not retryable. */
    readonly retry: (runId: RoutineRunId) => Effect.Effect<boolean>;
  }
>()("@j3-bots/server/routines/RoutineRuns") {}

export const layer = Layer.effect(
  RoutineRuns,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const telemetry = yield* Telemetry;
    const transaction = transactional(sql);
    const stops = stopTargets(sql);
    const ids = yield* Ids;
    const wakes = yield* Wakes;
    const changes = yield* ChangeLog;
    const entries = yield* Entries;
    const signals = yield* Signals;
    const view = runView(sql);
    const cards = runCards(sql, entries, changes);

    const routineRow = SqlSchema.findOneOption({
      Request: RoutineId,
      Result: RoutineRow,
      execute: (id) => sql`
        SELECT id, bot_id, trigger_json, enabled, webhook_secret, steps_json
        FROM routines WHERE id = ${id}
      `,
    });

    const endedRows = (routineId: RoutineId | null) => sql`
        SELECT r.id, r.routine_id, ro.bot_id, COALESCE(w.bot_id, ro.bot_id) AS wake_bot_id,
          CASE WHEN r.steps_json IS NULL THEN NULL ELSE r.step END AS step,
          r.wake_id, r.attempts, w.status AS wake_status,
          w.failure_reason AS wake_failure, w.updated_at AS wake_updated_at, d.seq AS dispatch_seq, d.status AS dispatch_status,
          d.outcome_json,
          EXISTS (
            SELECT 1 FROM entries e
            WHERE e.wake_id = r.wake_id AND e.author_kind = 'bot' AND e.kind = 'message'
          ) AS spoke
        FROM routine_runs r
        JOIN routines ro ON ro.id = r.routine_id
        LEFT JOIN wakes w ON w.id = r.wake_id
        LEFT JOIN dispatches d ON d.id = w.dispatch_id
        LEFT JOIN routine_run_steps cur ON cur.run_id = r.id AND cur.position = r.step
        WHERE r.status = 'running'
          -- A run with several steps settles from its bot step at work, not
          -- while it waits for a yes or before its first step starts.
          AND (r.steps_json IS NULL OR cur.state = 'doing')
          AND (w.id IS NULL OR w.status IN ('finished', 'cancelled', 'failed'))
          ${routineId === null ? sql`` : sql`AND r.routine_id = ${routineId}`}
        ORDER BY r.started_at, r.id
      `;

    const runWithKey = SqlSchema.findOneOption({
      Request: Schema.Struct({ routineId: RoutineId, key: Schema.String }),
      Result: Schema.Struct({ id: RoutineRunId, status: RunStatus }),
      execute: ({ routineId, key }) => sql`
        SELECT id, status FROM routine_runs WHERE routine_id = ${routineId} AND request_key = ${key}
      `,
    });

    const runsSince = SqlSchema.findAll({
      Request: Schema.Struct({ routineId: RoutineId, since: Schema.String }),
      Result: Schema.Struct({ started_at: Time }),
      execute: ({ routineId, since }) => sql`
        SELECT started_at FROM routine_runs
        WHERE routine_id = ${routineId} AND started_at > ${since}
        ORDER BY started_at
      `,
    });

    const recordChange = (botId: BotId, routineId: RoutineId) =>
      changes.record({ _tag: "routines", botId }, routineId);

    /** Drops the routine's oldest settled runs past `RUN_HISTORY`; the run going stays. */
    const prune = (routineId: RoutineId) => sql`
      DELETE FROM routine_runs
      WHERE routine_id = ${routineId} AND status <> 'running'
        AND id NOT IN (
          SELECT id FROM routine_runs WHERE routine_id = ${routineId} AND status <> 'running'
          ORDER BY started_at DESC, id DESC LIMIT ${RUN_HISTORY}
        )
    `;

    /** Settles the run, which then joins the routine's kept history. */
    const finish = Effect.fn("RoutineRuns.finish")(function* (
      run: typeof Identified.Type,
      status: "delivered" | "silent" | "failed",
      at: DateTime.Utc,
    ) {
      const ended = yield* sql`
        UPDATE routine_runs SET status = ${status}, finished_at = ${timeText(at)}, retry_at = NULL
        WHERE id = ${run.id} AND status = 'running'
        RETURNING id
      `;
      if (ended.length > 0) {
        yield* sql.afterCommit(
          telemetry.record({ event: "routine.ran", properties: { outcome: status } }),
        );
      }
      // The cap on the kept history holds there too.
      yield* prune(run.routine_id);
      yield* recordChange(run.bot_id, run.routine_id);
    });

    const steps = runSteps({
      sql,
      wakes,
      changes,
      signals,
      cards,
      finish: (run, status, at) => finish(run, status, at).pipe(Effect.orDie),
    });

    /** What became of a step's attempt that ended, as the step machine reads it. */
    const stepOutcome = Effect.fn("RoutineRuns.stepOutcome")(function* (
      run: Ended,
      now: DateTime.Utc,
    ): Effect.fn.Return<StepOutcome, never> {
      // A Stop of the step's bot that reached its turn, or its wake.
      const stopped =
        run.wake_status === "cancelled" ||
        (run.dispatch_seq !== null &&
          (yield* stops.covers(run.wake_bot_id, conversation, run.dispatch_seq)));
      switch (run.wake_status) {
        case null:
          return { _tag: "bot-gone" } as const;
        case "pending":
        case "dispatched":
          return { _tag: "going" } as const;
        case "cancelled":
          return { _tag: "stopped", partial: false } as const;
        case "failed":
          // The engine refused its envelope: the next attempt would fare no
          // better. Any other failure came before its turn started.
          if (run.wake_failure === "rejected" && !endedBeforeStart(run)) {
            return { _tag: "never-started", retry: Effect.succeed(false) } as const;
          }
          return {
            _tag: "never-started",
            retry:
              !stopped && run.attempts < RUN_ATTEMPTS && run.wake_id !== null
                ? Effect.as(Effect.orDie(retry(run, now)), true)
                : Effect.succeed(false),
          } as const;
        case "finished":
          if (run.dispatch_status !== null && OPEN_DISPATCH.includes(run.dispatch_status)) {
            return { _tag: "going" } as const;
          }
          if (stopped) return { _tag: "stopped", partial: true } as const;
          return { _tag: "ended", completed: run.outcome_json?._tag === "completed" } as const;
      }
    }, Effect.orDie);

    /**
     * Settles the runs whose wake ended: every routine's, or one routine's. A
     * row that cannot be read whole, its dispatch's outcome written by
     * another version of the server say, fails its run, which is logged, so
     * the routine's later runs are not all skipped behind it.
     */
    const settleEnded = Effect.fn("RoutineRuns.settleEnded")(function* (
      routineId: RoutineId | null,
    ) {
      const now = yield* DateTime.now;
      yield* steps.expire(now, routineId);
      for (const raw of yield* endedRows(routineId)) {
        const decoded = Schema.decodeUnknownOption(Ended)(raw);
        if (Option.isNone(decoded)) {
          const identified = Schema.decodeUnknownOption(Identified)(raw);
          if (Option.isNone(identified)) {
            yield* Effect.logError("A routine run could not be read to settle it");
            continue;
          }
          yield* Effect.logError("A routine run could not be read to settle it; it fails", {
            runId: identified.value.id,
          });
          yield* finish(identified.value, "failed", now);
          continue;
        }
        const run = decoded.value;
        if (run.step !== null) {
          yield* steps.settle({
            id: run.id,
            position: run.step,
            wakeId: run.wake_id,
            outcome: yield* stepOutcome(run, now),
            spoke: run.spoke,
            at: run.wake_updated_at ?? now,
          });
          continue;
        }
        let settlement = settlementOf(run);
        if (settlement._tag === "going") continue;
        if (settlement._tag === "attempt-failed") {
          // What the operator stopped is not tried again, also when its turn
          // ended on its own before the Stop's interrupt reached it.
          const stopped =
            run.dispatch_seq !== null &&
            (yield* stops.covers(run.bot_id, conversation, run.dispatch_seq));
          if (!stopped && run.attempts < RUN_ATTEMPTS && run.wake_id !== null) {
            yield* retry(run, now);
            continue;
          }
          settlement = { _tag: "settled", status: "failed" };
        }
        yield* finish(run, settlement.status, run.wake_updated_at ?? now);
      }
    }, Effect.orDie);

    /**
     * The run's next attempt: a new routine wake, which the runner gives a
     * fresh side session once the delay passes and the failed attempt's
     * session is out of use. The failed wake is the one it retries, so an
     * attempt is tried again once. The attempt is counted when it starts.
     */
    const retry = Effect.fn("RoutineRuns.retry")(function* (run: Ended, now: DateTime.Utc) {
      const [wakeId] = yield* wakes.record([
        {
          botId: run.wake_bot_id,
          kind: "routine",
          audience: conversation,
          payload: { _tag: "routine", routineId: run.routine_id, runId: run.id },
          sourceEntryId: null,
          hops: 0,
          retryOf: run.wake_id,
          cause: { _tag: "routine" },
        },
      ]);
      if (wakeId === undefined) {
        return yield* Effect.die(
          new TurnsInvariant({ invariant: "A routine's wake is always written" }),
        );
      }
      // What the failed attempt failed of is no longer the run's last word.
      yield* sql`
        UPDATE routine_runs SET wake_id = ${wakeId}, failure_json = NULL,
          retry_at = ${timeText(DateTime.addDuration(now, retryDelay(run.attempts)))}
        WHERE id = ${run.id} AND status = 'running'
      `;
      yield* recordChange(run.bot_id, run.routine_id);
    });

    /**
     * Records a run of the routine, in the caller's transaction: skipped
     * while its previous run is still going, otherwise running with its wake.
     * A run that starts clears the runs the routine missed. `dueAt` is when a
     * scheduled run was due; null for one a webhook or the operator asked for.
     */
    const begin = Effect.fn("RoutineRuns.begin")(function* (
      routine: { readonly id: RoutineId; readonly botId: BotId },
      request: {
        readonly body: string | null;
        readonly key: string | null;
        readonly dueAt: DateTime.Utc | null;
        /** The files a folder routine's run is started for. */
        readonly files?: ReadonlyArray<string>;
      },
    ) {
      yield* settleEnded(routine.id);
      const at = timeText(yield* DateTime.now);
      const files = request.files === undefined ? null : yield* encodeFiles(request.files);
      const dueAt = request.dueAt === null ? null : timeText(request.dueAt);
      const runId = RoutineRunId.make(yield* ids.make("run"));
      const going = yield* sql`
        SELECT 1 FROM routine_runs WHERE routine_id = ${routine.id} AND status = 'running'
      `;
      const row = yield* routineRow(routine.id);
      const stepped = Option.isSome(row) ? row.value.steps_json : null;
      if (going.length > 0) {
        yield* sql`
          INSERT INTO routine_runs (
            id, routine_id, status, request_key, due_at, started_at, finished_at
          ) VALUES (${runId}, ${routine.id}, 'skipped', ${request.key}, ${dueAt}, ${at}, ${at})
        `;
        yield* sql.afterCommit(
          telemetry.record({ event: "routine.ran", properties: { outcome: "skipped" } }),
        );
      } else if (stepped !== null) {
        // A routine with several steps: its run copies them, and the step
        // machine starts its first bot step and posts its card.
        const earlier = yield* sql<{ readonly id: string }>`
          SELECT id FROM routine_runs
          WHERE routine_id = ${routine.id} AND entry_id IS NOT NULL AND status = 'failed'
            AND stopped = 0
          ORDER BY started_at DESC, id DESC LIMIT 1
        `;
        yield* sql`
          INSERT INTO routine_runs (
            id, routine_id, status, trigger_data, request_key, due_at, started_at, steps_json,
            files_json
          ) VALUES (
            ${runId}, ${routine.id}, 'running', ${request.body}, ${request.key}, ${dueAt}, ${at},
            ${yield* encodeSteps(stepped)}, ${files}
          )
        `;
        yield* sql`
          UPDATE routines SET run_count = run_count + 1, missed_json = NULL WHERE id = ${routine.id}
        `;
        // The run it follows can no longer be tried again: its card says so.
        for (const { id } of earlier) yield* cards.refresh(RoutineRunId.make(id), false);
        yield* steps.begin(runId);
      } else {
        const [wakeId] = yield* wakes.record([
          {
            botId: routine.botId,
            kind: "routine",
            audience: conversation,
            payload: { _tag: "routine", routineId: routine.id, runId },
            sourceEntryId: null,
            hops: 0,
            retryOf: null,
            cause: { _tag: "routine" },
          },
        ]);
        if (wakeId === undefined) {
          return yield* Effect.die(
            new TurnsInvariant({ invariant: "A routine's wake is always written" }),
          );
        }
        yield* sql`
          INSERT INTO routine_runs (
            id, routine_id, wake_id, status, trigger_data, request_key, due_at, started_at,
            files_json
          ) VALUES (
            ${runId}, ${routine.id}, ${wakeId}, 'running', ${request.body}, ${request.key},
            ${dueAt}, ${at}, ${files}
          )
        `;
        yield* sql`
          UPDATE routines SET run_count = run_count + 1, missed_json = NULL WHERE id = ${routine.id}
        `;
      }
      yield* prune(routine.id);
      yield* recordChange(routine.botId, routine.id);
      return {
        runId,
        status: going.length > 0 ? "skipped" : "running",
        replayed: false,
      } satisfies RunReceipt;
    }, Effect.orDie);

    const due = (routine: {
      readonly id: RoutineId;
      readonly botId: BotId;
      readonly dueAt: DateTime.Utc;
    }) => begin(routine, { body: null, key: null, dueAt: routine.dueAt });

    const runNow = Effect.fn("RoutineRuns.runNow")(function* (routineId: RoutineId) {
      return yield* transaction(
        Effect.gen(function* () {
          const row = yield* routineRow(routineId).pipe(Effect.orDie);
          if (Option.isNone(row)) return yield* new NotFound({ resource: "routine" });
          return yield* begin(
            { id: row.value.id, botId: row.value.bot_id },
            { body: null, key: null, dueAt: null },
          );
        }),
      );
    });

    /**
     * Until when the routine may record no other run, when it recorded its
     * runs per minute already. `routine.run` can take the count past the
     * limit, so it may again once the tenth newest run, not the oldest,
     * leaves the window.
     */
    const limitedUntil = Effect.fn("RoutineRuns.limitedUntil")(function* (routineId: RoutineId) {
      const now = yield* DateTime.now;
      const windowStart = DateTime.subtractDuration(now, Duration.minutes(1));
      const recent = yield* runsSince({ routineId, since: timeText(windowStart) }).pipe(
        Effect.orDie,
      );
      const tenthNewest = recent[recent.length - WEBHOOK_RUNS_PER_MINUTE];
      return tenthNewest === undefined
        ? Option.none<DateTime.Utc>()
        : Option.some(DateTime.addDuration(tenthNewest.started_at, Duration.minutes(1)));
    });

    const triggered = Effect.fn("RoutineRuns.triggered")(function* (
      routine: { readonly id: RoutineId; readonly botId: BotId },
      body: string,
      files?: ReadonlyArray<string>,
    ) {
      yield* settleEnded(routine.id);
      const going = yield* sql`
        SELECT 1 FROM routine_runs WHERE routine_id = ${routine.id} AND status = 'running'
      `.pipe(Effect.orDie);
      if (going.length > 0) return { _tag: "busy" } satisfies TriggeredRunStart;
      const limited = yield* limitedUntil(routine.id);
      if (Option.isSome(limited)) {
        return { _tag: "limited", until: limited.value } satisfies TriggeredRunStart;
      }
      const receipt = yield* begin(routine, {
        body,
        key: null,
        dueAt: null,
        ...(files === undefined ? {} : { files }),
      });
      return { _tag: "started", runId: receipt.runId } satisfies TriggeredRunStart;
    });

    /**
     * Whether `presented` is `secret`. Their digests are compared in time that
     * does not depend on where they differ, and are of equal length, so not
     * even the secret's length shows.
     */
    const sameSecret = (presented: string, secret: string): boolean => {
      const digest = (text: string) =>
        NodeCrypto.createHash("sha256").update(text, "utf8").digest();
      return NodeCrypto.timingSafeEqual(digest(presented), digest(secret));
    };

    /**
     * The webhook routine `routineId` names, if `secret` is its secret. The
     * secret is compared even when there is no routine to compare it with.
     */
    const webhookRoutine = Effect.fn("RoutineRuns.webhookRoutine")(function* (input: {
      readonly routineId: string;
      readonly secret: string;
    }) {
      const id = Schema.decodeOption(RoutineId)(input.routineId);
      const row = Option.isSome(id)
        ? yield* routineRow(id.value).pipe(Effect.orDie)
        : Option.none<typeof RoutineRow.Type>();
      const secret = Option.match(row, {
        onNone: () => null,
        onSome: (found) => (found.trigger_json._tag === "webhook" ? found.webhook_secret : null),
      });
      const matches = sameSecret(input.secret, secret ?? "");
      return secret !== null && matches ? row : Option.none<typeof RoutineRow.Type>();
    });

    const admitWebhook = Effect.fn("RoutineRuns.admitWebhook")(function* (input: {
      readonly routineId: string;
      readonly secret: string;
    }) {
      if (Option.isNone(yield* webhookRoutine(input))) {
        return yield* new WebhookRefused({ reason: "unknown" });
      }
    });

    const webhook = Effect.fn("RoutineRuns.webhook")(function* (input: {
      readonly routineId: string;
      readonly secret: string;
      readonly body: string;
      readonly requestKey: string | null;
    }) {
      return yield* transaction(
        Effect.gen(function* () {
          const row = yield* webhookRoutine(input);
          if (Option.isNone(row)) return yield* new WebhookRefused({ reason: "unknown" });
          const routine = row.value;
          if (input.requestKey !== null) {
            const earlier = yield* runWithKey({
              routineId: routine.id,
              key: input.requestKey,
            }).pipe(Effect.orDie);
            if (Option.isSome(earlier)) {
              return {
                runId: earlier.value.id,
                status: earlier.value.status,
                replayed: true,
              } satisfies RunReceipt;
            }
          }
          if (!routine.enabled) return yield* new WebhookRefused({ reason: "paused" });
          const limited = yield* limitedUntil(routine.id);
          if (Option.isSome(limited)) return yield* new RateLimited({ retryAt: limited.value });
          return yield* begin(
            { id: routine.id, botId: routine.bot_id },
            { body: input.body, key: input.requestKey, dueAt: null },
          );
        }),
      );
    });

    const retryRun = Effect.fn("RoutineRuns.retryRun")(function* (runId: RoutineRunId) {
      const row = yield* view.cardRow(runId).pipe(Effect.orDie);
      if (Option.isNone(row)) return false;
      const shown = yield* view.toRun(row.value);
      return yield* steps.retry(runId, shown.retryable === true);
    });

    return RoutineRuns.of({
      due,
      runNow,
      admitWebhook,
      webhook,
      triggered,
      settle: settleEnded(null),
      expire: Effect.flatMap(DateTime.now, (now) => steps.expire(now)),
      report: Effect.fn("RoutineRuns.report")((input) =>
        steps.report(input.runId, input.wakeId, input.report),
      ),
      answer: steps.answer,
      retry: retryRun,
    });
  }),
);
