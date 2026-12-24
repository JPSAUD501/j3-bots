// SPDX-License-Identifier: AGPL-3.0-or-later
import { type BotAppId, type BotId, type RoomId, Sequence } from "@j3-bots/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { Flag, timeText } from "./columns.ts";

/**
 * What a change belongs to. `conversation`, `room`, `telegram` (a bot's
 * Telegram conversation), `routines` and `app` (a bot app's records) are
 * recorded in the `changes` table, which their subscriptions resume from;
 * `bot`, `sections`, `pins` and `apps` only tell live subscribers that a bot
 * itself, the roster's sections, the Pinned strip or the library of bot apps
 * changed. Every change of any scope is also told numbered (`Told`), which
 * the roster resumes from (decision 0157).
 */
export type ChangeScope =
  | { readonly _tag: "conversation"; readonly botId: BotId }
  | { readonly _tag: "room"; readonly roomId: RoomId }
  | { readonly _tag: "telegram"; readonly botId: BotId }
  | { readonly _tag: "routines"; readonly botId: BotId }
  | { readonly _tag: "app"; readonly appId: BotAppId }
  | { readonly _tag: "bot"; readonly botId: BotId }
  | { readonly _tag: "sections" }
  | { readonly _tag: "pins" }
  | { readonly _tag: "apps" };

/** The scopes the `changes` table records. */
type RecordedScope = Exclude<ChangeScope, { readonly _tag: "bot" | "sections" | "pins" | "apps" }>;

/** The `scope` column's value, and what a subscriber compares scopes by. */
export const scopeKey = (scope: ChangeScope): string => {
  switch (scope._tag) {
    case "room":
      return `room:${scope.roomId}`;
    case "app":
      return `app:${scope.appId}`;
    case "sections":
    case "pins":
    case "apps":
      return scope._tag;
    default:
      return `${scope._tag}:${scope.botId}`;
  }
};

/** One recorded change: the entity, and whether it was removed. */
interface Change {
  readonly sequence: Sequence;
  readonly entityId: string;
  readonly removed: boolean;
}

/**
 * Where a resumed subscription starts: the changes after its sequence, or
 * `gap` when they cannot all be told (too many, or the sequence is not one of
 * this history's), and the subscriber must start over from a snapshot.
 */
export type Resume =
  | { readonly _tag: "changes"; readonly changes: ReadonlyArray<Change> }
  | { readonly _tag: "gap" };

/**
 * A change as it was told: its scope, and its number among every change told
 * since the server started. Numbers grow by one with each change, in the
 * order subscribers receive them.
 */
export interface Told {
  readonly scope: ChangeScope;
  readonly number: number;
}

/**
 * The changes told after a number, as `ChangeLog.toldAfter` gives them: the
 * number told last, and each scope told after the one asked about, once.
 */
export interface ToldAfter {
  readonly number: number;
  readonly scopes: ReadonlyArray<ChangeScope>;
}

/** How many random bytes name a run of the server (`ChangeLog.run`). */
const RUN_BYTES = 5;

/** At most this many changes are replayed to a resuming subscriber. */
const REPLAY_LIMIT = 500;

const ChangeRow = Schema.Struct({
  seq: Sequence,
  entity_id: Schema.String,
  removed: Flag,
});

/**
 * How far the numbers move on at least at each start, which is more than one
 * run could have lost, and at random beyond that: two histories with the same
 * past, as a rollback of an update leaves them, then do not give out the same
 * numbers. Millions of starts fit in a safe integer.
 */
const LEAST_STRETCH = 2 ** 20;
const stretch = Effect.gen(function* () {
  const bytes = yield* (yield* SecureRandom.SecureRandom).randomBytes(4);
  const random = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0);
  return LEAST_STRETCH + (random >>> 2);
}).pipe(Effect.provide(SecureRandom.layerWebCrypto));

/**
 * Begins this run's stretch of the change numbers, before anything records a
 * change. A power cut can take back the newest changes, with the counter that
 * numbered them, while a client still holds their numbers (`Durability.ts`).
 * A row far past the counter keeps those numbers from being given to other
 * changes, so `since` knows them for lost.
 */
export const beginStretch = Effect.fn("ChangeLog.beginStretch")(function* (
  sql: SqlClient.SqlClient,
) {
  const at = timeText(yield* DateTime.now);
  const further = yield* stretch;
  yield* sql`
    INSERT INTO changes (seq, scope, entity_id, removed, created_at)
    SELECT COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'changes'), 0) + ${further},
      'start', '', 0, ${at}
  `;
});

/**
 * The server's change history, and the live signal that it moved. Every write
 * to something a client renders records its change in the same transaction;
 * subscribers are told once that transaction commits, then read what changed
 * since the last sequence they sent.
 */
export class ChangeLog extends Context.Service<
  ChangeLog,
  {
    /** Records a change, and signals it once the surrounding transaction commits. */
    readonly record: (
      scope: RecordedScope,
      entityId: string,
      removed?: boolean,
    ) => Effect.Effect<void>;
    /** Signals a change subscribers read from current state, once the transaction commits. */
    readonly touch: (scope: ChangeScope) => Effect.Effect<void>;
    /** Signals from now on. Subscribe before reading a snapshot, so no change falls between. */
    readonly subscribe: Effect.Effect<PubSub.Subscription<ChangeScope>, never, Scope.Scope>;
    /**
     * Each change from now on, numbered as it is told. Subscribe before
     * reading `toldAfter` and what changed, so no change falls between.
     */
    readonly subscribeTold: Effect.Effect<PubSub.Subscription<Told>, never, Scope.Scope>;
    /**
     * What this run of the server calls itself: numbers of another run say
     * nothing here. Drawn at random as the server starts.
     */
    readonly run: string;
    /** The number told last: 0 before the first change. */
    readonly told: Effect.Effect<number>;
    /**
     * The number told last, and every scope told after `after` (each once,
     * however many times), read together. None when `after` is past the
     * number told last: this run never told it. Nothing is forgotten while
     * the server runs; it keeps one number for each scope ever told.
     */
    readonly toldAfter: (after: number) => Effect.Effect<Option.Option<ToldAfter>>;
    /** The newest sequence: a snapshot read in the same transaction is current as of it. */
    readonly watermark: Effect.Effect<Sequence>;
    /** The changes in `scope` after `after`, oldest first. */
    readonly since: (scope: RecordedScope, after: Sequence) => Effect.Effect<Resume>;
  }
>()("@j3-bots/server/persistence/ChangeLog") {}

export const layer = Layer.effect(
  ChangeLog,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const pubsub = yield* PubSub.unbounded<ChangeScope>();
    const toldPubSub = yield* PubSub.unbounded<Told>();
    // Short, since every roster frame carries it: it only has to differ from
    // the run before, and 40 random bits do.
    const run = Array.from(
      yield* (yield* SecureRandom.SecureRandom).randomBytes(RUN_BYTES),
      (byte) => byte.toString(16).padStart(2, "0"),
    ).join("");
    // The number told last, and the last number each scope was told at, by its key.
    let told = 0;
    const lastTold = new Map<string, Told>();

    // Numbered and published in one step, which no other fiber comes between:
    // subscribers receive the numbers in order.
    const tell = (scope: ChangeScope) =>
      Effect.sync(() => {
        told += 1;
        const change: Told = { scope, number: told };
        lastTold.set(scopeKey(scope), change);
        PubSub.publishUnsafe(toldPubSub, change);
      });

    const publishAfterCommit = (scope: ChangeScope) =>
      sql.afterCommit(
        tell(scope).pipe(Effect.andThen(PubSub.publish(pubsub, scope)), Effect.asVoid),
      );

    const toldAfter = (after: number) =>
      Effect.sync((): Option.Option<ToldAfter> => {
        if (after > told) return Option.none();
        const scopes: Array<ChangeScope> = [];
        if (after < told) {
          for (const change of lastTold.values()) {
            if (change.number > after) scopes.push(change.scope);
          }
        }
        return Option.some({ number: told, scopes });
      });

    const record = Effect.fn("ChangeLog.record")(function* (
      scope: RecordedScope,
      entityId: string,
      removed = false,
    ) {
      const at = timeText(yield* DateTime.now);
      yield* sql`
        INSERT INTO changes (scope, entity_id, removed, created_at)
        VALUES (${scopeKey(scope)}, ${entityId}, ${removed ? 1 : 0}, ${at})
      `.pipe(Effect.orDie);
      yield* publishAfterCommit(scope);
    });

    const watermark = SqlSchema.findOne({
      Request: Schema.Void,
      Result: Schema.Struct({ seq: Sequence }),
      execute: () => sql`SELECT COALESCE(MAX(seq), 0) AS seq FROM changes`,
    })(undefined).pipe(
      Effect.orDie,
      Effect.map(({ seq }) => seq),
    );

    // Every number given out is a row's, and rows are kept: one without a row
    // belongs to a change that a power cut or a restored database took back.
    const isKnown = SqlSchema.findOne({
      Request: Sequence,
      Result: Schema.Struct({ known: Flag }),
      execute: (seq) => sql`
        SELECT ${seq} = 0 OR EXISTS (SELECT 1 FROM changes WHERE seq = ${seq}) AS known
      `,
    });

    const changesAfter = SqlSchema.findAll({
      Request: Schema.Struct({ scope: Schema.String, after: Sequence }),
      Result: ChangeRow,
      execute: ({ scope, after }) => sql`
        SELECT seq, entity_id, removed FROM changes
        WHERE scope = ${scope} AND seq > ${after}
        ORDER BY seq
        LIMIT ${REPLAY_LIMIT + 1}
      `,
    });

    const since = Effect.fn("ChangeLog.since")(function* (scope: RecordedScope, after: Sequence) {
      const { known } = yield* isKnown(after);
      if (!known) return { _tag: "gap" } satisfies Resume;
      const rows = yield* changesAfter({ scope: scopeKey(scope), after });
      if (rows.length > REPLAY_LIMIT) return { _tag: "gap" } satisfies Resume;
      return {
        _tag: "changes",
        changes: rows.map((row) => ({
          sequence: row.seq,
          entityId: row.entity_id,
          removed: row.removed,
        })),
      } satisfies Resume;
    }, Effect.orDie);

    return ChangeLog.of({
      record,
      touch: publishAfterCommit,
      subscribe: PubSub.subscribe(pubsub),
      subscribeTold: PubSub.subscribe(toldPubSub),
      run,
      told: Effect.sync(() => told),
      toldAfter,
      watermark,
      since,
    });
  }),
).pipe(Layer.provide(SecureRandom.layerWebCrypto));
