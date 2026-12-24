// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- Effect's file has only `sync`, which writes the file's times too.
import * as NodeFsPromises from "node:fs/promises";
import { errnoCode } from "@j3-bots/processes";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";

/** The disk did not take the database's latest commits: a power cut may still take them back. */
export class NotOnDisk extends Schema.TaggedError<NotOnDisk>()("NotOnDisk", {
  /** The system's error code, such as `EIO`. */
  code: Schema.String,
}) {
  override get message(): string {
    return `The database's latest changes could not be written to the disk (${this.code}).`;
  }
}

const notOnDisk = (cause: unknown) => new NotOnDisk({ code: errnoCode(cause) ?? "unknown" });

/**
 * Writes what the system holds of a file to its disk, off the event loop. Only
 * a test gives another: a disk that is slow, that fails, or whose power goes.
 */
export const DataSync = Context.Reference<
  (file: NodeFsPromises.FileHandle) => Effect.Effect<void, NotOnDisk>
>("@j3-bots/server/persistence/Durability/DataSync", {
  defaultValue: () => (file) => Effect.tryPromise({ try: () => file.datasync(), catch: notOnDisk }),
});

/**
 * When the database's commits are on the disk. A commit ends before they are
 * (`Sqlite.ts`), so whatever leaves the server for good, and can neither be
 * taken back nor asked for again, waits here first: an answer, a turn, a
 * Telegram message. Reading, and what follows the database live, never does.
 */
export class Durability extends Context.Service<
  Durability,
  {
    /**
     * Ends once every commit made before this was asked for is on the disk;
     * at once when they all are. Everyone who asks while the disk is written
     * shares the next write. Never awaited inside a transaction, whose own
     * writes it could not cover: that is a defect.
     */
    readonly settled: Effect.Effect<void, NotOnDisk>;
    /**
     * `settled`, asking a disk that refuses again for a few seconds: for what
     * someone waits for, and would be told failed though it is done.
     */
    readonly patiently: Effect.Effect<void, NotOnDisk>;
  }
>()("@j3-bots/server/persistence/Durability") {}

const PATIENCE = { schedule: Schedule.spaced("1 second"), times: 5 } as const;

/**
 * Over the open database at `databasePath`, whose write-ahead log is there
 * once it was written to. What it holds by then, such as its migrations, is
 * on the disk before anything else uses it.
 */
export const layer = (databasePath: string) =>
  Layer.effect(
    Durability,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const dataSync = yield* DataSync;
      // One file for as long as SQLite has the database open: a checkpoint
      // rewinds or empties it, and only the last connection to close deletes
      // it. Windows writes out only a file opened for writing.
      const log = yield* Effect.acquireRelease(
        Effect.tryPromise({
          try: () => NodeFsPromises.open(`${databasePath}-wal`, "r+"),
          catch: notOnDisk,
        }),
        (file) => Effect.promise(() => file.close()),
      );
      const writing = yield* Semaphore.make(1);

      /**
       * The rows this connection ever changed, which every commit that wrote
       * something moves on. Outside a transaction it counts none still open:
       * the connection is one, and a statement waits for the open one.
       */
      const changed = SqlSchema.findOne({
        Request: Schema.Void,
        Result: Schema.Struct({ changed: Schema.Int }),
        execute: () => sql`SELECT total_changes() AS changed`,
      })(undefined).pipe(
        Effect.orDie,
        Effect.map((row) => row.changed),
      );
      const checkpoint = SqlSchema.findOne({
        Request: Schema.Void,
        Result: Schema.Struct({ busy: Schema.Int }),
        execute: () => sql`PRAGMA wal_checkpoint(TRUNCATE)`,
      })(undefined).pipe(
        Effect.mapError(() => new NotOnDisk({ code: "SQLITE_IOERR" })),
        Effect.filterOrFail(
          ({ busy }) => busy === 0,
          () => new NotOnDisk({ code: "SQLITE_BUSY" }),
        ),
      );

      let onDisk = -1;
      // Once a write failed, the system may count those bytes as written, so
      // writing the log again proves nothing, and nothing after them in it
      // can be read back. SQLite moves them to the database itself instead,
      // and begins the log again.
      let broken = false;

      const write = Effect.gen(function* () {
        const covers = yield* changed;
        yield* broken ? checkpoint : dataSync(log);
        broken = false;
        onDisk = covers;
      }).pipe(
        Effect.tapError((error) =>
          Effect.suspend(() => {
            broken = true;
            return Effect.logError("The database's latest changes are not on the disk").pipe(
              Effect.annotateLogs({ code: error.code }),
            );
          }),
        ),
        // The disk goes on writing whoever stops waiting, and one write runs at a time.
        Effect.uninterruptible,
      );

      const settled = Effect.gen(function* () {
        if (Option.isSome(yield* Effect.serviceOption(sql.transactionService))) {
          return yield* Effect.die(new Error("The disk was waited for inside a transaction"));
        }
        const asked = yield* changed;
        if (asked <= onDisk) return;
        // A write that runs may have begun before the caller's commit. The
        // first to follow it covers everyone who waits by then.
        yield* writing.withPermits(1)(
          Effect.suspend(() => (asked <= onDisk ? Effect.void : write)),
        );
      });

      yield* write;
      return Durability.of({ settled, patiently: Effect.retry(settled, PATIENCE) });
    }),
  );
