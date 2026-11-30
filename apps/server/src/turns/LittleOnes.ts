// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  BotId,
  EntryId,
  LittleOne,
  LittleOneHistory,
  LittleOneId,
  MAX_LITTLE_ONES,
  NotFound,
  RoomId,
} from "@j3-bots/contracts";
import {
  Engine,
  type EngineLittleOne,
  type EngineLittleOneHistory,
  LittleOneSource,
  TurnId,
} from "@j3-bots/engine-t3";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { Entries } from "../entries/Entries.ts";
import { ChangeLog } from "../persistence/ChangeLog.ts";
import { json } from "../persistence/columns.ts";
import { transactional } from "../persistence/transaction.ts";
import { SessionRowId } from "./model.ts";
import { sameWork, shownOne, WorkColumn } from "./turnWork.ts";

/**
 * How deep a little one's history saves the histories of the little ones it
 * handed work to, and theirs: deeper ones show, without opening.
 */
const MAX_DEPTH = 3;

/** The turn a little one is listed under. */
export interface TurnKey {
  readonly sessionId: SessionRowId;
  readonly turnId: TurnId;
  /** The room the turn spoke to, null for the bot's own conversation. */
  readonly roomId: RoomId | null;
}

/**
 * A little one as the turn's work last showed it, and where the engine keeps
 * its history: null to keep what was known, as for a little one a lost
 * session ended.
 */
export interface Listed {
  readonly one: LittleOne;
  readonly source: LittleOneSource | null;
}

const OneJson = json(LittleOne);
const HistoryJson = json(LittleOneHistory);
const encodeOne = Schema.encodeEffect(OneJson);
const encodeHistory = Schema.encodeEffect(HistoryJson);
const encodeWork = Schema.encodeEffect(WorkColumn);

const Row = Schema.Struct({
  id: LittleOneId,
  session_id: SessionRowId,
  engine_turn_id: TurnId,
  room_id: Schema.NullOr(RoomId),
  one_json: OneJson,
  source: Schema.NullOr(LittleOneSource),
  history_json: Schema.NullOr(HistoryJson),
});
type Row = typeof Row.Type;

const isWorking = (one: LittleOne) => one.status === "working";

/**
 * Whether a little one's history opens: while it works, when the engine keeps
 * one; once it ended, when the server saved it then.
 */
const opensNow = (row: Pick<Row, "one_json" | "source" | "history_json">) =>
  isWorking(row.one_json) ? row.source !== null : row.history_json !== null;

/**
 * Little ones' histories (decision 0139). The observer lists each little one
 * a turn's work shows, with where the engine keeps its history; this keeps
 * them in `little_ones`, says which open, saves each history as its little
 * one ends, and serves `work.littleOne`: from the engine while the little one
 * works, then as saved. A history that cannot be read as its little one ends
 * is not kept, and its little one does not open: never half of one.
 */
export class LittleOnes extends Context.Service<
  LittleOnes,
  {
    /** Keeps the little ones a turn's work lists, in the caller's transaction. */
    readonly listed: (turn: TurnKey, ones: ReadonlyArray<Listed>) => Effect.Effect<void>;
    /** Of these little ones, those whose history opens now. */
    readonly opens: (ids: ReadonlyArray<LittleOneId>) => Effect.Effect<ReadonlySet<LittleOneId>>;
    /**
     * Saves, in the background, the history of each little one of the turn
     * that ended with none saved. One whose read failed before is read again
     * only when `retry`, as when the turn or its session ends. Run it after
     * the listing commits.
     */
    readonly save: (turn: TurnKey, options: { readonly retry: boolean }) => Effect.Effect<void>;
    readonly follow: (id: LittleOneId) => Stream.Stream<LittleOneHistory, NotFound>;
  }
>()("@j3-bots/server/turns/LittleOnes") {}

/** Little ones as the engine tells them, to list. */
export const toldOnes = (ones: ReadonlyArray<EngineLittleOne>): ReadonlyArray<Listed> =>
  ones.map((one) => ({ one: shownOne(one, new Set()), source: one.source }));

export const layer = Layer.effect(
  LittleOnes,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const engine = yield* Engine;
    const entries = yield* Entries;
    const changes = yield* ChangeLog;
    const scope = yield* Scope.Scope;
    const transaction = transactional(sql);
    /** The little ones whose saved history was just written or dropped. */
    const ended = yield* PubSub.unbounded<LittleOneId>();
    /** Saves under way, and reads that failed since the server started. */
    const saving = new Set<LittleOneId>();
    const unreadable = new Set<LittleOneId>();

    const rowOf = SqlSchema.findOneOption({
      Request: LittleOneId,
      Result: Row,
      execute: (id) => sql`
        SELECT id, session_id, engine_turn_id, room_id, one_json, source, history_json
        FROM little_ones WHERE id = ${id}
      `,
    });

    const unsaved = SqlSchema.findAll({
      Request: Schema.Struct({ sessionId: SessionRowId, turnId: TurnId }),
      Result: Row,
      execute: ({ sessionId, turnId }) => sql`
        SELECT id, session_id, engine_turn_id, room_id, one_json, source, history_json
        FROM little_ones
        WHERE session_id = ${sessionId} AND engine_turn_id = ${turnId} AND parent_id IS NULL
          AND history_json IS NULL AND json_extract(one_json, '$.status') <> 'working'
      `,
    });

    const opensRows = SqlSchema.findAll({
      Request: Schema.Array(LittleOneId),
      Result: Schema.Struct({
        id: LittleOneId,
        one_json: OneJson,
        source: Schema.NullOr(LittleOneSource),
        history_json: Schema.NullOr(Schema.String),
      }),
      execute: (ids) => sql`
        SELECT id, one_json, source, history_json FROM little_ones
        WHERE id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))
      `,
    });

    const turnWorkOf = SqlSchema.findOneOption({
      Request: Schema.Struct({ sessionId: SessionRowId, turnId: TurnId }),
      Result: Schema.Struct({
        work_json: WorkColumn,
        work_fold_entry_id: Schema.NullOr(EntryId),
        bot_id: BotId,
      }),
      execute: ({ sessionId, turnId }) => sql`
        SELECT t.work_json, t.work_fold_entry_id, s.bot_id
        FROM turns t JOIN sessions s ON s.id = t.session_id
        WHERE t.session_id = ${sessionId} AND t.engine_turn_id = ${turnId}
      `,
    });

    const opens = (ids: ReadonlyArray<LittleOneId>) =>
      ids.length === 0
        ? Effect.succeed<ReadonlySet<LittleOneId>>(new Set())
        : opensRows(ids).pipe(
            Effect.map(
              (rows): ReadonlySet<LittleOneId> =>
                new Set(
                  rows
                    .filter((row) =>
                      isWorking(row.one_json) ? row.source !== null : row.history_json !== null,
                    )
                    .map((row) => row.id),
                ),
            ),
            Effect.orDie,
          );

    /** Keeps little ones under a turn, and under the little one that handed them work. */
    const keep = Effect.fnUntraced(function* (
      turn: TurnKey,
      parent: LittleOneId | null,
      ones: ReadonlyArray<Listed>,
    ) {
      for (const { one, source } of ones) {
        const shown = yield* encodeOne(shownOne(one, new Set()));
        yield* sql`
          INSERT INTO little_ones
            (id, session_id, engine_turn_id, room_id, parent_id, one_json, source)
          VALUES (
            ${one.id}, ${turn.sessionId}, ${turn.turnId}, ${turn.roomId}, ${parent},
            ${shown}, ${source}
          )
          ON CONFLICT (id) DO UPDATE SET
            session_id = excluded.session_id,
            engine_turn_id = excluded.engine_turn_id,
            room_id = excluded.room_id,
            parent_id = excluded.parent_id,
            one_json = excluded.one_json,
            source = COALESCE(excluded.source, source)
        `;
      }
    }, Effect.orDie);

    const listed = (turn: TurnKey, ones: ReadonlyArray<Listed>) => keep(turn, null, ones);

    /** The history as a client is shown it, its little ones listed and marked as they open. */
    const shownHistory = Effect.fnUntraced(function* (
      row: Row,
      history: EngineLittleOneHistory,
      depth: number,
    ) {
      const turn = { sessionId: row.session_id, turnId: row.engine_turn_id, roomId: row.room_id };
      const nested = history.ones.slice(-MAX_LITTLE_ONES);
      yield* transaction(keep(turn, row.id, toldOnes(nested)));
      const open =
        depth < MAX_DEPTH ? yield* opens(nested.map((one) => one.id)) : new Set<LittleOneId>();
      const current = Option.getOrElse(yield* rowOf(row.id).pipe(Effect.orDie), () => row).one_json;
      return {
        one: shownOne(current, new Set([row.id])),
        task: history.task,
        steps: history.steps,
        earlier: history.earlier,
        found: history.found,
        ones: nested.map((one) => shownOne(one, open)),
      } satisfies LittleOneHistory;
    });

    /**
     * Reads a little one's history now and keeps it, with those of the little
     * ones it handed work to, theirs first. Whether it was kept: a read that
     * fails drops any history kept before.
     */
    const saveRow: (row: Row, depth: number) => Effect.Effect<boolean> = Effect.fnUntraced(
      function* (row: Row, depth: number) {
        const read =
          row.source === null
            ? Option.none<EngineLittleOneHistory>()
            : yield* engine.readLittleOne(row.source).pipe(Effect.option);
        if (Option.isNone(read)) {
          unreadable.add(row.id);
          yield* sql`UPDATE little_ones SET history_json = NULL WHERE id = ${row.id}`.pipe(
            Effect.orDie,
          );
          return false;
        }
        unreadable.delete(row.id);
        if (depth < MAX_DEPTH) {
          const turn = {
            sessionId: row.session_id,
            turnId: row.engine_turn_id,
            roomId: row.room_id,
          };
          const nested = read.value.ones.slice(-MAX_LITTLE_ONES);
          yield* transaction(keep(turn, row.id, toldOnes(nested)));
          for (const one of nested) {
            const kept = yield* rowOf(one.id).pipe(Effect.orDie);
            if (Option.isSome(kept) && !isWorking(kept.value.one_json)) {
              yield* saveRow(kept.value, depth + 1);
            }
          }
        }
        const history = yield* shownHistory(row, read.value, depth);
        yield* sql`
          UPDATE little_ones SET history_json = ${yield* encodeHistory(history)}
          WHERE id = ${row.id}
        `.pipe(Effect.orDie);
        return true;
      },
      Effect.orDie,
    );

    /** The turn's work as shown, each little one marked as it opens now. */
    const reshow = Effect.fnUntraced(function* (turn: TurnKey) {
      yield* transaction(
        Effect.gen(function* () {
          const found = yield* turnWorkOf(turn).pipe(Effect.orDie);
          if (Option.isNone(found) || found.value.work_json === null) return;
          const work = found.value.work_json;
          const open = yield* opens(work.littleOnes.ones.map((one) => one.id));
          const next = {
            ...work,
            littleOnes: {
              ...work.littleOnes,
              ones: work.littleOnes.ones.map((one) => shownOne(one, open)),
            },
          };
          if (sameWork(work, next)) return;
          yield* sql`
            UPDATE turns SET work_json = ${yield* encodeWork(next)}
            WHERE session_id = ${turn.sessionId} AND engine_turn_id = ${turn.turnId}
          `.pipe(Effect.orDie);
          const foldId = found.value.work_fold_entry_id;
          const fold = foldId === null ? Option.none() : yield* entries.find(foldId);
          if (Option.isSome(fold) && fold.value.entry._tag === "work-fold") {
            yield* entries.update({ ...fold.value.entry, work: next });
          }
          yield* changes.touch({ _tag: "bot", botId: found.value.bot_id });
        }),
      );
    });

    const save = (turn: TurnKey, options: { readonly retry: boolean }) =>
      Effect.gen(function* () {
        const rows = (yield* unsaved(turn).pipe(Effect.orDie)).filter(
          (row) => !saving.has(row.id) && (options.retry || !unreadable.has(row.id)),
        );
        if (rows.length === 0) return;
        for (const row of rows) saving.add(row.id);
        yield* Effect.gen(function* () {
          for (const row of rows) yield* saveRow(row, 0);
          yield* reshow(turn);
        }).pipe(
          Effect.ensuring(
            Effect.sync(() => rows.forEach((row) => saving.delete(row.id))).pipe(
              Effect.andThen(Effect.forEach(rows, (row) => PubSub.publish(ended, row.id))),
            ),
          ),
          Effect.catchCause((cause) =>
            Effect.logError("A little one's history was not saved", cause),
          ),
          Effect.forkIn(scope),
        );
      });

    const follow = (id: LittleOneId) =>
      Stream.unwrap(
        Effect.gen(function* () {
          // Subscribed before the row is read, so an end saved between is seen.
          const done = yield* PubSub.subscribe(ended);
          const found = yield* rowOf(id).pipe(Effect.orDie);
          if (Option.isNone(found) || (!opensNow(found.value) && !saving.has(found.value.id))) {
            return yield* new NotFound({ resource: "little-one" });
          }
          const row = found.value;
          /** The history saved as it ended, if it was. */
          const saved = Stream.unwrap(
            rowOf(id).pipe(
              Effect.orDie,
              Effect.map((latest) =>
                Option.isSome(latest) && latest.value.history_json !== null
                  ? Stream.succeed(latest.value.history_json)
                  : Stream.empty,
              ),
            ),
          );
          const nowEnded = Stream.fromSubscription(done).pipe(
            Stream.filter((each) => each === id),
            Stream.take(1),
            Stream.runDrain,
          );
          if (!isWorking(row.one_json)) {
            if (row.history_json !== null) return Stream.succeed(row.history_json);
            // Ended, its history still being saved: as it was, or not found.
            return Stream.fromEffect(
              nowEnded.pipe(
                Effect.andThen(rowOf(id).pipe(Effect.orDie)),
                Effect.flatMap((latest) =>
                  Option.isSome(latest) && latest.value.history_json !== null
                    ? Effect.succeed(latest.value.history_json)
                    : Effect.fail(new NotFound({ resource: "little-one" })),
                ),
              ),
            );
          }
          if (row.source === null) return saved;
          return engine.followLittleOne(row.source).pipe(
            Stream.mapEffect((history) => shownHistory(row, history, 0)),
            // A lost stream waits for the little one's end.
            Stream.catch(() => Stream.never),
            Stream.interruptWhen(nowEnded),
            Stream.concat(saved),
          );
        }),
      );

    return LittleOnes.of({ listed, opens, save, follow });
  }),
);
