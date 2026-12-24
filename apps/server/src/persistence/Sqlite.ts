// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- Effect's file has only `sync`, which writes the file's times too.
import * as NodeFsPromises from "node:fs/promises";
import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import * as ServerConfig from "../config.ts";
import { beginStretch } from "./ChangeLog.ts";
import * as Checkpoints from "./checkpoints/Checkpoints.ts";
import * as Durability from "./Durability.ts";
import { runMigrations } from "./Migrations.ts";

// The client opens one connection in WAL mode with a busy timeout. Foreign keys
// are a per-connection setting in SQLite, so they are turned on here.
const setup = Layer.effectDiscard(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`PRAGMA foreign_keys = ON`;
    // SQLite's default (FULL) waits for the disk at each commit, and holds the
    // event loop meanwhile. Here a commit only hands its bytes to the system,
    // and what must survive a power cut waits for them on its own (`Durability`).
    yield* sql`PRAGMA synchronous = NORMAL`;
    // macOS alone: a plain `fsync` leaves the bytes in the disk's own cache.
    // `Durability` does not, and a checkpoint must not undo what it promised
    // as it writes over a log that was safe.
    yield* sql`PRAGMA checkpoint_fullfsync = ON`;
    yield* runMigrations();
    // `Durability` puts it on the disk before a client can be given a number after it.
    yield* beginStretch(sql);
  }),
);

/** The database at `<J3_HOME>/j3.sqlite`, migrated before anything uses it, and when it is on the disk. */
export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const { databasePath } = yield* ServerConfig.ServerConfig;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    yield* fs.makeDirectory(path.dirname(databasePath), { recursive: true });
    // Before SQLite opens it, which makes it when it is missing, and closed after.
    const file = yield* Effect.acquireRelease(
      Effect.promise(() => NodeFsPromises.open(databasePath, "a+", 0o600)),
      (opened) => Effect.promise(() => opened.close()),
    );
    return Durability.layer(databasePath).pipe(
      Layer.provide(Checkpoints.layer(databasePath, file)),
      Layer.provideMerge(setup),
      Layer.provideMerge(SqliteClient.layer({ filename: databasePath })),
    );
  }),
);
