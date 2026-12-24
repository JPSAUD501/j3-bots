// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- What the worker was started with, which only node:worker_threads gives.
import * as NodeWorkerThreads from "node:worker_threads";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeWorkerRunner from "@effect/platform-node/NodeWorkerRunner";
import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as RpcServer from "effect/rpc/RpcServer";
import type * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";
import * as SqlSchema from "effect/sql/SqlSchema";
import { logState, MOVE_AT, PAGE_BYTES } from "./log.ts";
import { CheckpointFailed, CheckpointRpcs } from "./protocol.ts";

// The checkpoint worker: a thread of the server's own that waits for the disk
// while the write-ahead log moves into the database, which SQLite would
// otherwise do inside whichever commit fills the log. The bundled build runs
// it as `checkpointWorker.mjs` (`installation.ts`).

const SqliteFailure = Schema.Struct({ errcode: Schema.Int });
const sqliteFailure = Schema.decodeUnknownOption(SqliteFailure);

const failed = (error: unknown) => {
  const found = SqlError.isSqlError(error) ? sqliteFailure(error.reason.cause) : Option.none();
  return new CheckpointFailed({
    code: Option.match(found, {
      onNone: () => "unknown",
      onSome: ({ errcode }) => `SQLITE_${errcode}`,
    }),
  });
};

const version = (sql: SqlClient.SqlClient) =>
  SqlSchema.findOne({
    Request: Schema.Void,
    Result: Schema.Struct({ user_version: Schema.Int }),
    execute: () => sql`PRAGMA user_version`,
  })(undefined);

const handlers = CheckpointRpcs.toLayer(
  Effect.gen(function* () {
    const filename = yield* Schema.decodeUnknownEffect(Schema.String)(NodeWorkerThreads.workerData);
    const sql = yield* SqliteClient.make({ filename });
    // As the server's own connection (`Sqlite.ts`): these decide what a
    // checkpoint and the log's new start wait for.
    yield* sql`PRAGMA synchronous = NORMAL`;
    yield* sql`PRAGMA checkpoint_fullfsync = ON`;
    yield* sql`PRAGMA wal_autocheckpoint = 0`;
    // A log that grew past where it is moved gives the space back.
    yield* sql`PRAGMA journal_size_limit = ${sql.literal(String(MOVE_AT * PAGE_BYTES))}`;

    const restart = Effect.gen(function* () {
      const { log, checkpointed } = yield* logState(sql);
      if (checkpointed < log) return false;
      // The first write after the whole log moved begins it again, and waits
      // for the disk to have its new header. This one changes nothing, so
      // that the server's next does not wait.
      const { user_version } = yield* version(sql);
      yield* sql`PRAGMA user_version = ${sql.literal(String(user_version))}`;
      // One page is this write alone: another program that reads the
      // database can have kept the log going.
      return (yield* logState(sql)).log === 1;
    });

    return {
      move: () => sql`PRAGMA wal_checkpoint(PASSIVE)`.pipe(Effect.asVoid, Effect.mapError(failed)),
      restart: () => Effect.mapError(restart, failed),
    };
  }).pipe(Effect.provide(Reactivity.layer), Effect.orDie),
);

RpcServer.layer(CheckpointRpcs).pipe(
  Layer.provide(handlers),
  Layer.provide(RpcServer.layerProtocolWorkerRunner),
  Layer.provide(NodeWorkerRunner.layer),
  Layer.launch,
  NodeRuntime.runMain,
);
