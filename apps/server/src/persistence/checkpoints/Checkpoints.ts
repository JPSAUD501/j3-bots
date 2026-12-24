// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- Effect's Node worker platform runs the worker thread it is handed, which only node:worker_threads makes, and its file has only `sync`.
import type * as NodeFsPromises from "node:fs/promises";
import * as NodeWorkerThreads from "node:worker_threads";
import * as NodeWorker from "@effect/platform-node/NodeWorker";
import { errnoCode } from "@j3-bots/processes";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as RpcClient from "effect/rpc/RpcClient";
import * as SqlClient from "effect/sql/SqlClient";
import { installation } from "../../installation.ts";
import { logState, MOVE_AT } from "./log.ts";
import { CheckpointFailed, CheckpointRpcs } from "./protocol.ts";

/**
 * Moves the write-ahead log into the database from a thread of its own, so
 * that no commit waits for the disk to have it: a checkpoint waits for the
 * log, then for the database, and the log's next start for its header.
 */
export class Checkpoints extends Context.Service<
  Checkpoints,
  {
    /** Moves all of the log into the database, on the disk when this ends, and begins the log again. */
    readonly empty: Effect.Effect<void, CheckpointFailed>;
  }
>()("@j3-bots/server/persistence/checkpoints/Checkpoints") {}

/** How often the log's length is looked at. */
const EVERY = "30 seconds";

/**
 * The length at which the database waits for the log to be moved: writes that
 * never pause would otherwise keep it from ever beginning again.
 */
const WAIT_AT = 4 * MOVE_AT;

/** How long the worker waits for more before it ends. */
const IDLE = "1 minute";

const worker = (databasePath: string) =>
  RpcClient.layerProtocolWorker({
    minSize: 0,
    maxSize: 1,
    concurrency: 1,
    timeToLive: IDLE,
  }).pipe(
    Layer.provide(
      Layer.unwrap(
        Effect.gen(function* () {
          // A release whose manifest does not decode stops the server before it serves anything.
          const { checkpointWorkerEntryPoint } = yield* installation.pipe(Effect.orDie);
          return NodeWorker.layer(
            () =>
              new NodeWorkerThreads.Worker(checkpointWorkerEntryPoint, {
                workerData: databasePath,
              }),
          );
        }),
      ),
    ),
    Layer.orDie,
  );

/**
 * Over the open database at `databasePath`, whose own checkpoints it takes
 * the place of. `file` is that file too, open from before SQLite opened it
 * until after it closed it: closing a file any sooner would release every
 * lock SQLite holds on it (POSIX).
 */
export const layer = (databasePath: string, file: NodeFsPromises.FileHandle) =>
  Layer.effect(
    Checkpoints,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcClient.make(CheckpointRpcs);
      yield* sql`PRAGMA wal_autocheckpoint = 0`;

      const lost = () => new CheckpointFailed({ code: "WORKER" });
      const move = client.move().pipe(Effect.catchTag("RpcClientError", lost));
      const restart = client.restart().pipe(Effect.catchTag("RpcClientError", lost));
      /**
       * Moves the log while the server writes on. SQLite waits for the disk to
       * have the database only once nothing is left to move, which here would
       * leave all of it to the moment the server's statements wait.
       */
      const moveAhead = move.pipe(
        Effect.andThen(
          Effect.tryPromise({
            try: () => file.datasync(),
            catch: (cause) => new CheckpointFailed({ code: errnoCode(cause) ?? "unknown" }),
          }),
        ),
      );
      /**
       * Runs `effect` while no statement of the server's does: they wait for
       * the connection, and the event loop goes on. A write during a restart
       * would instead hold the loop until SQLite let it in.
       */
      const alone = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        Effect.scoped(Effect.andThen(Effect.orDie(sql.reserve), effect));

      const empty = moveAhead.pipe(
        Effect.andThen(alone(Effect.andThen(move, restart))),
        Effect.filterOrFail(
          (restarted) => restarted,
          () => new CheckpointFailed({ code: "SQLITE_BUSY" }),
        ),
        Effect.asVoid,
        Effect.uninterruptible,
      );

      const tidy = Effect.gen(function* () {
        const { log } = yield* logState(sql).pipe(Effect.orDie);
        if (log < MOVE_AT) return;
        if (log >= WAIT_AT) return yield* empty;
        yield* moveAhead;
        // Not when something was written meanwhile: the next look tries again.
        yield* alone(restart);
      }).pipe(Effect.uninterruptible);

      yield* Effect.sleep(EVERY).pipe(
        Effect.andThen(tidy),
        Effect.catchCauseIf(
          (cause) => !Cause.hasInterruptsOnly(cause),
          (cause) => Effect.logError("The database's log was not moved into it", cause),
        ),
        Effect.forever,
        Effect.forkScoped,
      );
      return Checkpoints.of({ empty });
    }),
  ).pipe(Layer.provide(worker(databasePath)));
