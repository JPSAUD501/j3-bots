// SPDX-License-Identifier: AGPL-3.0-or-later
import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import * as ServerConfig from "../config.ts";
import { runMigrations } from "./Migrations.ts";

// The client opens one connection in WAL mode with a busy timeout. Foreign keys
// and how a commit reaches the disk are settings of the connection, made here.
const setup = Layer.effectDiscard(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`PRAGMA foreign_keys = ON`;
    // SQLite runs on the event loop, which FULL, the default, holds at every commit until the disk
    // has written: seconds on a slow card. In WAL mode NORMAL never corrupts the database, though a
    // power cut may take back the last commits. A crash of the server takes none.
    yield* sql`PRAGMA synchronous = NORMAL`;
    yield* runMigrations();
  }),
);

/** The database at `<J3_HOME>/j3.sqlite`, migrated before anything uses it. */
export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const { databasePath } = yield* ServerConfig.ServerConfig;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    yield* fs.makeDirectory(path.dirname(databasePath), { recursive: true });
    return setup.pipe(Layer.provideMerge(SqliteClient.layer({ filename: databasePath })));
  }),
);
