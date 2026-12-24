// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  BotId,
  type BotMoment,
  type BotState,
  type EngineStatus,
  EntryId,
  ProviderId,
  type UsageLimitKind,
} from "@j3-bots/contracts";
import { TurnOutcome } from "@j3-bots/engine-t3";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { EngineState } from "../engine/EngineState.ts";
import { ChangeLog } from "../persistence/ChangeLog.ts";
import { json, Time, timeText } from "../persistence/columns.ts";
import { limitReset, RememberedReset, rememberedOf, spentWindows } from "./limitReset.ts";
import { STALL_AFTER } from "./model.ts";
import { shownSteps } from "./shownStep.ts";
import { WorkColumn } from "./turnWork.ts";

const Card = Schema.Struct({ bot_id: BotId, entry_id: EntryId });

/** A card an engine request holds a turn on, with when that turn started, while it runs. */
const EngineCard = Schema.Struct({
  bot_id: BotId,
  entry_id: EntryId,
  turn_started_at: Schema.NullOr(Time),
});

const RunningTurn = Schema.Struct({
  bot_id: BotId,
  started_at: Time,
  last_activity_at: Time,
  work_fold_entry_id: Schema.NullOr(EntryId),
  work_json: WorkColumn,
  retrying: Schema.BooleanFromBit,
  /** It is a routine's, in a side session. */
  side: Schema.BooleanFromBit,
  said_entry_id: Schema.NullOr(EntryId),
});

const Continuation = Schema.Struct({
  bot_id: BotId,
  continuation_resumes_at: Time,
  outcome_json: Schema.NullOr(json(TurnOutcome)),
  provider_id: ProviderId,
  /** When the turn whose continuation is pending ended. */
  finished_at: Schema.NullOr(Time),
  early_continuation_refused: Schema.BooleanFromBit,
  ...RememberedReset,
});

const BotRow = Schema.Struct({ id: BotId, provider_id: Schema.String });

const BotIds = Schema.Array(BotId);

/** The bots a query found, as a set. */
const Found = Schema.Struct({ bot_id: BotId });

/** By bot, from rows that name theirs. */
const byBot = <A extends { readonly bot_id: BotId }>(rows: ReadonlyArray<A>) =>
  new Map(rows.map((row) => [row.bot_id, row]));

/**
 * What each bot is doing, for the roster (`docs/architecture/server.md`, 4. The
 * turn is observed): read from what the observer applied, never from a
 * client's timer. An engine request waiting on the operator comes first, then
 * a connector's request for input a call waits on, then a running turn, then a turn blocked until a usage limit resets, then an
 * `ask` card or a browser help card the bot is waiting on.
 */
/** Where a bot's opening is (`BotStanding.opening`). */
export type OpeningStage = "none" | "to-come" | "started";

/** A bot's state and what its row says beside it. */
export interface BotStanding {
  readonly state: BotState;
  /**
   * Whether a change of the bot's settings waits for background work in its
   * main session, which a Stop ends (`EngineSessions`, Settings alignment).
   */
  readonly settingsHeld: boolean;
  /**
   * Whether the AI of one of the bot's sessions ignores the engine's stop
   * there (`Bot.forceStop`): the session records the turn it ignores it on,
   * and no Force stop of that turn waits for the engine yet.
   */
  readonly forceStop: boolean;
  /**
   * Whether a Stop of the bot has a session whose work it has not seen end,
   * and the bot is at nothing that Stop does not end (`Bot.stopping`). The
   * server's own Stop of a single turn is not one.
   */
  readonly stopping: boolean;
  /** Whether it is at a request on a person's screen (`Bot.onScreen`). */
  readonly onScreen: boolean;
  /**
   * Where the bot's opening is: still to come while its `first-run` wake
   * waits, started once the wake is in a dispatch, and over, or never was,
   * otherwise (`Bot.opening`, `Bot.openingStarted`).
   */
  readonly opening: OpeningStage;
  /** What last happened to it that its avatar shows (`Bot.moment`), or null for nothing yet. */
  readonly moment: BotMoment | null;
}

export class BotStates extends Context.Service<
  BotStates,
  {
    readonly of: (botId: BotId) => Effect.Effect<BotState>;
    /**
     * Where each of the bots stands (`BotStanding`), by bot, read together in
     * a few queries however many bots there are: the roster reads every bot
     * at once. A bot that does not exist is idle.
     */
    readonly standings: (
      botIds: ReadonlyArray<BotId>,
    ) => Effect.Effect<ReadonlyMap<BotId, BotStanding>>;
    /** Tells the roster about turns that just went quiet long enough to look stalled. */
    readonly watchStalls: Effect.Effect<never>;
    /**
     * Tells the roster about the bots on a provider whose usage limit came,
     * went or moved: a bot without a turn reads as blocked by its provider's.
     */
    readonly watchProviders: Effect.Effect<never>;
    /**
     * Shows the bot typing while `effect` runs: its running turn's state
     * says so (`BotState`'s `typing`). The speech pacing holds a message for
     * that long before posting it (`Speech`, First contact).
     */
    readonly typing: <A, E, R>(
      botId: BotId,
      effect: Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, E, R>;
  }
>()("@j3-bots/server/turns/BotStates") {}

export const layer = Layer.effect(
  BotStates,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const engineState = yield* EngineState;
    const changes = yield* ChangeLog;
    /** How many held messages each typing bot has: one shows it typing. */
    const typists = new Map<BotId, number>();

    // Each query reads every bot asked about at once. One that picks a row
    // for each bot ranks the bot's rows as the bot's own query would order
    // them, and keeps the first.

    // The request's own turn, not whichever turn of the bot runs: a routine's
    // side session may run one of its own meanwhile.
    const engineCards = SqlSchema.findAll({
      Request: BotIds,
      Result: EngineCard,
      execute: (botIds) => sql`
        SELECT bot_id, entry_id, turn_started_at FROM (
          SELECT s.bot_id, r.entry_id, t.started_at AS turn_started_at,
            ROW_NUMBER() OVER (PARTITION BY s.bot_id ORDER BY r.rowid) AS place
          FROM engine_requests r JOIN sessions s ON s.id = r.session_id
          LEFT JOIN turns t ON t.session_id = r.session_id AND t.engine_turn_id = r.engine_turn_id
            AND t.finished_at IS NULL
          WHERE ${sql.in("s.bot_id", botIds)} AND s.lost_at IS NULL AND r.closed_at IS NULL
        )
        WHERE place = 1
      `,
    });

    /** A connector's request for input that a call of the bot's waits on, in its conversation. */
    const inputCards = SqlSchema.findAll({
      Request: BotIds,
      Result: Card,
      execute: (botIds) => sql`
        SELECT bot_id, entry_id FROM (
          SELECT conversation_bot_id AS bot_id, id AS entry_id,
            ROW_NUMBER() OVER (PARTITION BY conversation_bot_id ORDER BY seq) AS place
          FROM entries
          WHERE ${sql.in("conversation_bot_id", botIds)} AND kind = 'connector-input'
            AND json_extract(body_json, '$.status._tag') = 'pending'
        )
        WHERE place = 1
      `,
    });

    const runningTurns = SqlSchema.findAll({
      Request: BotIds,
      Result: RunningTurn,
      execute: (botIds) => sql`
        SELECT bot_id, started_at, last_activity_at, work_fold_entry_id, work_json, retrying,
          side, said_entry_id
        FROM (
          SELECT s.bot_id, t.started_at, t.last_activity_at, t.work_fold_entry_id, t.work_json,
            t.retrying, s.purpose = 'side' AS side, t.said_entry_id,
            ROW_NUMBER() OVER (
              PARTITION BY s.bot_id ORDER BY s.purpose = 'main' DESC, t.started_at DESC
            ) AS place
          FROM sessions s JOIN turns t
            ON t.session_id = s.id AND t.engine_turn_id = s.admitted_turn_id
          WHERE ${sql.in("s.bot_id", botIds)} AND s.lost_at IS NULL AND t.finished_at IS NULL
        )
        WHERE place = 1
      `,
    });

    const shown = shownSteps(sql);

    /**
     * How many little ones the bot's turns that have ended still have at
     * work, in its conversation or a room: the work a turn handed off goes on
     * after its reply (decision 0095). A quiet turn's are not shown, and a
     * routine's turn keeps none. A bot with none has no row.
     */
    const handedOff = SqlSchema.findAll({
      Request: BotIds,
      Result: Schema.Struct({ bot_id: BotId, n: Schema.Int }),
      execute: (botIds) => sql`
        SELECT s.bot_id, SUM(json_extract(t.work_json, '$.littleOnes.working')) AS n
        FROM sessions s JOIN turns t ON t.session_id = s.id
        WHERE ${sql.in("s.bot_id", botIds)} AND s.lost_at IS NULL AND t.finished_at IS NOT NULL
          AND t.quiet = 0 AND json_extract(t.work_json, '$.littleOnes.working') > 0
        GROUP BY s.bot_id
      `,
    });

    /**
     * The bot's last two turns in its conversation and its rooms, newest
     * first, which its moment is read from: a routine's side session and a
     * quiet turn are not shown, so they are not counted either. `asked` says
     * a message or an answer of the operator's woke the turn.
     */
    const lastTurns = SqlSchema.findAll({
      Request: BotIds,
      Result: Schema.Struct({
        bot_id: BotId,
        started_at: Time,
        finished_at: Schema.NullOr(Time),
        outcome_json: Schema.NullOr(json(TurnOutcome)),
        worked: Schema.BooleanFromBit,
        asked: Schema.BooleanFromBit,
      }),
      execute: (botIds) => sql`
        SELECT l.bot_id, l.started_at, l.finished_at, l.outcome_json,
          l.work_fold_entry_id IS NOT NULL AS worked,
          EXISTS (
            SELECT 1 FROM dispatches d JOIN wakes w ON w.dispatch_id = d.id
            WHERE d.session_id = l.session_id AND d.engine_turn_id = l.engine_turn_id
              AND w.kind = 'user'
          ) AS asked
        FROM (
          SELECT s.bot_id, t.session_id, t.engine_turn_id, t.started_at, t.finished_at,
            t.outcome_json, t.work_fold_entry_id,
            ROW_NUMBER() OVER (
              PARTITION BY s.bot_id ORDER BY t.started_at DESC, t.rowid DESC
            ) AS place
          FROM sessions s JOIN turns t ON t.session_id = s.id
          WHERE ${sql.in("s.bot_id", botIds)} AND s.purpose = 'main' AND t.quiet = 0
        ) l
        WHERE l.place <= 2
        ORDER BY l.bot_id, l.place
      `,
    });

    /** How many turns with work each bot has ended well, in its conversation and its rooms. */
    const finishedWork = SqlSchema.findAll({
      Request: BotIds,
      Result: Schema.Struct({ bot_id: BotId, n: Schema.Int }),
      execute: (botIds) => sql`
        SELECT s.bot_id, COUNT(*) AS n
        FROM sessions s JOIN turns t ON t.session_id = s.id
        WHERE ${sql.in("s.bot_id", botIds)} AND s.purpose = 'main' AND t.quiet = 0
          AND t.work_fold_entry_id IS NOT NULL
          AND json_extract(t.outcome_json, '$._tag') = 'completed'
        GROUP BY s.bot_id
      `,
    });

    const continuations = SqlSchema.findAll({
      Request: BotIds,
      Result: Continuation,
      execute: (botIds) => sql`
        SELECT c.bot_id, c.continuation_resumes_at, c.outcome_json, s.provider_id,
          t.finished_at, c.early_continuation_refused, t.limit_resets_at, t.limit_kind
        FROM (
          SELECT bot_id, session_id, engine_turn_id, continuation_resumes_at, outcome_json,
            early_continuation_refused,
            ROW_NUMBER() OVER (PARTITION BY bot_id ORDER BY continuation_resumes_at) AS place
          FROM dispatches
          WHERE ${sql.in("bot_id", botIds)} AND status = 'delivered'
            AND continuation_resumes_at IS NOT NULL
        ) c
        JOIN sessions s ON s.id = c.session_id
        LEFT JOIN turns t ON t.session_id = c.session_id AND t.engine_turn_id = c.engine_turn_id
        WHERE c.place = 1
      `,
    });

    /**
     * The bot's oldest open card it waits on between turns: an `ask` it ended
     * a turn on, a request for help in its browser, or a run of its routine
     * waiting for the operator's yes. The open `ask` cards are read first
     * (`CROSS JOIN`): with no statistics, the planner would scan the entries
     * for the bot's instead.
     */
    const askCards = SqlSchema.findAll({
      Request: BotIds,
      Result: Card,
      execute: (botIds) => sql`
        SELECT bot_id, entry_id FROM (
          SELECT bot_id, entry_id, ROW_NUMBER() OVER (PARTITION BY bot_id ORDER BY seq) AS place
          FROM (
            SELECT e.author_bot_id AS bot_id, a.entry_id, e.seq
            FROM ask_cards a CROSS JOIN entries e ON e.id = a.entry_id
            WHERE ${sql.in("e.author_bot_id", botIds)} AND a.closed_at IS NULL
            UNION ALL
            SELECT b.bot_id, b.entry_id, e.seq
            FROM browser_help_cards b JOIN entries e ON e.id = b.entry_id
            WHERE ${sql.in("b.bot_id", botIds)} AND b.closed_at IS NULL
            UNION ALL
            SELECT ro.bot_id, r.entry_id, e.seq FROM routine_runs r
            JOIN routines ro ON ro.id = r.routine_id
            JOIN routine_run_steps s ON s.run_id = r.id AND s.position = r.step
            JOIN entries e ON e.id = r.entry_id
            WHERE ${sql.in("ro.bot_id", botIds)} AND r.status = 'running' AND s.state = 'waiting'
          )
        )
        WHERE place = 1
      `,
    });

    const providers = SqlSchema.findAll({
      Request: BotIds,
      Result: BotRow,
      execute: (botIds) => sql`SELECT id, provider_id FROM bots WHERE ${sql.in("id", botIds)}`,
    });

    const heldSessions = SqlSchema.findAll({
      Request: BotIds,
      Result: Found,
      execute: (botIds) => sql`
        SELECT DISTINCT bot_id FROM sessions
        WHERE ${sql.in("bot_id", botIds)} AND purpose = 'main' AND retired_at IS NULL
          AND lost_at IS NULL AND settings_pending > 0 AND settings_held = 1
      `,
    });

    const ignoringSessions = SqlSchema.findAll({
      Request: BotIds,
      Result: Found,
      execute: (botIds) => sql`
        SELECT DISTINCT bot_id FROM sessions
        WHERE ${sql.in("bot_id", botIds)} AND lost_at IS NULL AND engine_retired_at IS NULL
          AND stop_ignored_turn_id IS NOT NULL
          AND force_stop_turn_id IS NOT stop_ignored_turn_id
      `,
    });

    /**
     * Each bot whose Stops still wait for a session's work to end, unless it
     * is also at work a new Stop would end and none of them does: a turn, or
     * the background work that holds its settings, in another session, or a
     * request on a person's screen begun after the last of them.
     */
    const unsettledStops = SqlSchema.findAll({
      Request: BotIds,
      Result: Found,
      execute: (botIds) => sql`
        WITH stopping AS (
          SELECT p.bot_id, t.session_id, p.created_at FROM stop_targets t
          JOIN stops p ON p.id = t.stop_id JOIN sessions s ON s.id = t.session_id
          WHERE ${sql.in("p.bot_id", botIds)} AND p.scope = 'bot' AND p.engine_turn_id IS NULL
            AND t.stopped_at IS NULL AND s.lost_at IS NULL
        )
        SELECT DISTINCT bot_id FROM stopping
        WHERE NOT EXISTS (
          SELECT 1 FROM sessions s
          WHERE s.bot_id = stopping.bot_id AND s.lost_at IS NULL
            AND s.id NOT IN (SELECT session_id FROM stopping)
            AND (
              EXISTS (
                SELECT 1 FROM turns
                WHERE turns.session_id = s.id AND turns.engine_turn_id = s.admitted_turn_id
                  AND turns.finished_at IS NULL
              )
              OR (
                s.purpose = 'main' AND s.retired_at IS NULL
                AND s.settings_pending > 0 AND s.settings_held = 1
              )
            )
        )
        AND NOT EXISTS (
          SELECT 1 FROM screen_requests r JOIN entries e ON e.id = r.entry_id
          WHERE r.ended IS NULL AND e.conversation_bot_id = stopping.bot_id
            AND r.started_at > (
              SELECT MAX(last.created_at) FROM stopping last WHERE last.bot_id = stopping.bot_id
            )
        )
      `,
    });

    const screenRuns = SqlSchema.findAll({
      Request: BotIds,
      Result: Found,
      execute: (botIds) => sql`
        SELECT DISTINCT entries.conversation_bot_id AS bot_id
        FROM screen_requests JOIN entries ON entries.id = screen_requests.entry_id
        WHERE screen_requests.ended IS NULL
          AND ${sql.in("entries.conversation_bot_id", botIds)}
      `,
    });

    /** Each bot whose `first-run` wake waits, and whether one is in a dispatch. */
    const openingWakes = SqlSchema.findAll({
      Request: BotIds,
      Result: Schema.Struct({ bot_id: BotId, started: Schema.BooleanFromBit }),
      execute: (botIds) => sql`
        SELECT bot_id, MAX(status = 'dispatched') AS started FROM wakes
        WHERE ${sql.in("bot_id", botIds)} AND status IN ('pending', 'dispatched')
          AND json_extract(payload_json, '$._tag') = 'first-run'
        GROUP BY bot_id
      `,
    });

    /**
     * When a pending continuation's turn goes on, and which limit's reset
     * that is: the reset `limitReset` reads from its provider's windows, at
     * which the server continues it (`EarlyContinuations`), when that comes
     * before the engine's own and the engine has not refused it; otherwise
     * the engine's.
     */
    const continuationReset = (
      pending: typeof Continuation.Type,
      engine: EngineStatus,
    ): { readonly retryAt: DateTime.Utc; readonly limit?: UsageLimitKind } => {
      const engineAt = pending.continuation_resumes_at;
      const outcome = pending.outcome_json;
      if (
        outcome?._tag !== "failed" ||
        pending.finished_at === null ||
        pending.early_continuation_refused
      ) {
        return { retryAt: engineAt };
      }
      const usage = engine.providers.find((p) => p.id === pending.provider_id)?.usage ?? [];
      const reset = limitReset(usage, {
        retryAt: outcome.retryAt,
        failedAt: pending.finished_at,
        remembered: rememberedOf(pending),
      });
      if (reset.resetsAt === null || DateTime.isGreaterThan(reset.resetsAt, engineAt)) {
        return { retryAt: engineAt };
      }
      return {
        retryAt: reset.resetsAt,
        ...(reset.limit === null ? {} : { limit: reset.limit }),
      };
    };

    /** What the bots' states are read from, read in one transaction. */
    const facts = Effect.fn("BotStates.facts")(function* (botIds: ReadonlyArray<BotId>) {
      const turns = byBot(yield* runningTurns(botIds));
      const folds = [...turns.values()].flatMap((turn) =>
        turn.work_fold_entry_id === null ? [] : [turn.work_fold_entry_id],
      );
      return {
        engineCards: byBot(yield* engineCards(botIds)),
        inputCards: byBot(yield* inputCards(botIds)),
        turns,
        steps: yield* shown(folds),
        handedOff: byBot(yield* handedOff(botIds)),
        continuations: byBot(yield* continuations(botIds)),
        askCards: byBot(yield* askCards(botIds)),
        providers: new Map((yield* providers(botIds)).map((row) => [row.id, row.provider_id])),
        held: new Set((yield* heldSessions(botIds)).map((row) => row.bot_id)),
        ignoring: new Set((yield* ignoringSessions(botIds)).map((row) => row.bot_id)),
        stopping: new Set((yield* unsettledStops(botIds)).map((row) => row.bot_id)),
        onScreen: new Set((yield* screenRuns(botIds)).map((row) => row.bot_id)),
        openings: byBot(yield* openingWakes(botIds)),
        lastTurns: Map.groupBy(yield* lastTurns(botIds), (row) => row.bot_id),
        finishedWork: byBot(yield* finishedWork(botIds)),
      };
    }, sql.withTransaction);

    type Facts = Effect.Success<ReturnType<typeof facts>>;

    /**
     * The bot's state, from `facts`: an engine request waiting on the
     * operator comes first, then a connector's request for input a call
     * waits on, then a running turn, then a turn blocked until a usage limit
     * resets, then a card the bot is waiting on. `out` is how many little
     * ones its ended turns still have at work.
     */
    const stateOf = (
      botId: BotId,
      found: Facts,
      now: DateTime.Utc,
      engine: EngineStatus,
      out: number,
    ): BotState => {
      const card = found.engineCards.get(botId);
      if (card !== undefined) {
        return { _tag: "waiting", entryId: card.entry_id, since: card.turn_started_at };
      }

      // The turn in the bot's own conversation first, then a routine's.
      const turn = found.turns.get(botId);
      const input = found.inputCards.get(botId);
      if (input !== undefined) {
        return { _tag: "waiting", entryId: input.entry_id, since: turn?.started_at ?? null };
      }
      if (turn !== undefined) {
        const quiet = turn.last_activity_at;
        const stalled = Duration.isGreaterThan(DateTime.distance(quiet, now), STALL_AFTER);
        const since = turn.started_at;
        const fold = turn.work_fold_entry_id;
        const step = fold === null ? undefined : found.steps.get(fold);
        const work = turn.work_json;
        const typing = typists.has(botId);
        const retrying = turn.retrying;
        const routine = turn.side ? { routine: { said: turn.said_entry_id } } : {};
        // A plan or a little one is work as visible as a step.
        if (step === undefined && work === null) {
          return { _tag: "thinking", since, stalled, typing, retrying, ...routine };
        }
        const running = step !== undefined && step.status === "running";
        return {
          _tag: "working",
          since,
          stalled,
          typing,
          retrying,
          ...routine,
          activity: running ? step.label : null,
          activityKind: running ? step.kind : null,
          tool: running ? step.tool : null,
          ...(running && step.skill !== undefined ? { skill: step.skill } : {}),
          ...(running && step.browser !== undefined ? { browserAction: step.browser.action } : {}),
          littleOnes: (work?.littleOnes.working ?? 0) + out,
        };
      }

      const pending = found.continuations.get(botId);
      if (pending !== undefined) {
        const outcome = pending.outcome_json;
        return {
          _tag: "blocked",
          failure: outcome?._tag === "failed" ? outcome.failure : "usage-limit",
          ...continuationReset(pending, engine),
        };
      }
      const providerId = found.providers.get(botId);
      if (providerId !== undefined) {
        const provider = engine.providers.find((p) => p.id === providerId);
        if (provider?.status._tag === "limited") {
          return { _tag: "blocked", failure: "usage-limit", retryAt: provider.status.resetsAt };
        }
      }

      const asked = found.askCards.get(botId);
      // No turn runs: the bot waits between turns, on a card it asked.
      if (asked !== undefined) return { _tag: "waiting", entryId: asked.entry_id, since: null };
      return { _tag: "idle" };
    };

    /**
     * What last happened to the bot, from its last two turns (`lastTurns`):
     * its last turn that has ended, when that ended well, and whether its
     * last turn set off again after one that failed.
     */
    const momentOf = (botId: BotId, found: Facts): BotMoment | null => {
      const [last, before] = found.lastTurns.get(botId) ?? [];
      if (last === undefined) return null;
      const ended = last.finished_at === null ? before : last;
      const finished =
        ended !== undefined &&
        ended.finished_at !== null &&
        ended.outcome_json?._tag === "completed"
          ? {
              at: ended.finished_at,
              asked: ended.asked,
              worked: ended.worked
                ? Duration.toSeconds(DateTime.distance(ended.started_at, ended.finished_at))
                : 0,
              count: found.finishedWork.get(botId)?.n ?? 0,
            }
          : null;
      const recovered = before?.outcome_json?._tag === "failed" ? last.started_at : null;
      return { finished, recovered };
    };

    const standings = Effect.fn("BotStates.standings")(function* (botIds: ReadonlyArray<BotId>) {
      const result = new Map<BotId, BotStanding>();
      if (botIds.length === 0) return result;
      const found = yield* facts(botIds);
      const now = yield* DateTime.now;
      const engine = yield* engineState.current;
      for (const botId of botIds) {
        const out = found.handedOff.get(botId)?.n ?? 0;
        const state = stateOf(botId, found, now, engine, out);
        const opening = found.openings.get(botId);
        result.set(botId, {
          // Whatever the bot does now, the little ones a turn handed off still work.
          state: state._tag === "working" || out === 0 ? state : { ...state, littleOnes: out },
          settingsHeld: found.held.has(botId),
          forceStop: found.ignoring.has(botId),
          stopping: found.stopping.has(botId),
          onScreen: found.onScreen.has(botId),
          opening: opening === undefined ? "none" : opening.started ? "started" : "to-come",
          moment: momentOf(botId, found),
        });
      }
      return result;
    }, Effect.orDie);

    const of = Effect.fn("BotStates.of")(function* (botId: BotId) {
      const standing = (yield* standings([botId])).get(botId);
      return standing?.state ?? ({ _tag: "idle" } as const);
    });

    const quietSince = SqlSchema.findAll({
      Request: Schema.String,
      Result: Schema.Struct({ bot_id: BotId }),
      execute: (before) => sql`
        SELECT DISTINCT s.bot_id FROM sessions s JOIN turns t
          ON t.session_id = s.id AND t.engine_turn_id = s.admitted_turn_id
        WHERE s.lost_at IS NULL AND t.finished_at IS NULL AND t.last_activity_at < ${before}
      `,
    });

    /** Bots already reported stalled, so a quiet turn is reported once, not every minute. */
    const reported = new Set<BotId>();

    const checkStalls = Effect.gen(function* () {
      const before = timeText(DateTime.subtractDuration(yield* DateTime.now, STALL_AFTER));
      const stalled = new Set(
        (yield* quietSince(before).pipe(Effect.orDie)).map((row) => row.bot_id),
      );
      for (const botId of new Set([...stalled, ...reported])) {
        // Entering or leaving the stall changes what the roster shows.
        if (stalled.has(botId) !== reported.has(botId)) {
          yield* changes.touch({ _tag: "bot", botId });
          if (stalled.has(botId)) reported.add(botId);
          else reported.delete(botId);
        }
      }
    });

    const watchStalls = checkStalls.pipe(
      Effect.repeat(Schedule.spaced(Duration.minutes(1))),
      Effect.andThen(Effect.never),
    );

    const onProvider = SqlSchema.findAll({
      Request: ProviderId,
      Result: Found,
      execute: (providerId) => sql`SELECT id AS bot_id FROM bots WHERE provider_id = ${providerId}`,
    });

    /**
     * Each provider's usage limit as a bot's state reads it: when it resets,
     * or none, with the windows used up, which a pending continuation's reset
     * is read from (`continuationReset`).
     */
    const limitsOf = (status: EngineStatus) =>
      new Map(
        status.providers.map((provider) => [
          provider.id,
          `${
            provider.status._tag !== "limited"
              ? "none"
              : provider.status.resetsAt === null
                ? "limited"
                : DateTime.formatIso(provider.status.resetsAt)
          }|${spentWindows(provider.usage)}`,
        ]),
      );

    const watchProviders = Effect.suspend(() => {
      // The limits as the bots' states last read them: the first status is
      // the one the server started with, which every state read since has.
      let before: ReadonlyMap<ProviderId, string> | null = null;
      return engineState.changes.pipe(
        Stream.map(limitsOf),
        Stream.runForEach(
          Effect.fn("BotStates.providerLimits")(function* (limits) {
            const previous = before;
            before = limits;
            if (previous === null) return;
            for (const providerId of new Set([...previous.keys(), ...limits.keys()])) {
              if (previous.get(providerId) === limits.get(providerId)) continue;
              for (const { bot_id } of yield* onProvider(providerId).pipe(Effect.orDie)) {
                yield* changes.touch({ _tag: "bot", botId: bot_id });
              }
            }
          }),
        ),
        Effect.andThen(Effect.never),
      );
    });

    const touched = (botId: BotId, by: number) =>
      Effect.suspend(() => {
        const count = (typists.get(botId) ?? 0) + by;
        if (count > 0) typists.set(botId, count);
        else typists.delete(botId);
        return changes.touch({ _tag: "bot", botId });
      });

    const typing = <A, E, R>(botId: BotId, effect: Effect.Effect<A, E, R>) =>
      Effect.acquireUseRelease(
        touched(botId, 1),
        () => effect,
        () => touched(botId, -1),
      );

    return BotStates.of({ of, standings, watchStalls, watchProviders, typing });
  }),
);
