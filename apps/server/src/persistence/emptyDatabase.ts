// SPDX-License-Identifier: AGPL-3.0-or-later
import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient";
import { platformErrorCode, whileHeld } from "@j3-bots/processes";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Reactivity from "effect/reactivity/Reactivity";

/** The files SQLite keeps beside a database: what a reset that deletes it deletes with it. */
const BESIDE = ["-wal", "-shm", "-journal"] as const;

/**
 * Empties the SQLite database at `location` in place, every table and view
 * of it dropped (`secure_delete` overwrites what they held): false, or a
 * failure, when SQLite cannot, as the file is not a database or is damaged.
 * A file left in place stays usable while another connection holds it open,
 * which on Windows forbids deleting it.
 */
const emptyInPlace = Effect.fn("emptyInPlace")(function* (location: string) {
  const sql = yield* SqliteClient.make({ filename: location }).pipe(
    Effect.provide(Reactivity.layer),
  );
  yield* sql`PRAGMA foreign_keys = OFF`;
  yield* sql`PRAGMA secure_delete = ON`;
  const checked = yield* sql<{ readonly quick_check: string }>`PRAGMA quick_check`;
  if (checked.length !== 1 || checked[0]?.quick_check !== "ok") return false;
  yield* sql.withTransaction(
    Effect.gen(function* () {
      const entries = yield* sql<{ readonly type: string; readonly name: string }>`
          SELECT type, name FROM sqlite_schema
          WHERE type IN ('view', 'table') AND name NOT LIKE 'sqlite_%'
        `;
      // Views first, as one may name a table.
      for (const { name } of entries.filter((entry) => entry.type === "view"))
        yield* sql`DROP VIEW ${sql(name)}`;
      for (const { name } of entries.filter((entry) => entry.type === "table"))
        yield* sql`DROP TABLE ${sql(name)}`;
    }),
  );
  yield* sql`PRAGMA wal_checkpoint(TRUNCATE)`;
  return true;
});

/**
 * Leaves the SQLite database at `location` with nothing in it, for a file of
 * the server's own that it can no longer read: emptied in place, or deleted
 * with the files beside it when SQLite cannot empty it. The caller closes
 * its own connection to it first.
 */
export const emptyDatabase = Effect.fn("emptyDatabase")(function* (location: string) {
  const fs = yield* FileSystem.FileSystem;
  const emptied = yield* emptyInPlace(location).pipe(
    Effect.scoped,
    Effect.orElseSucceed(() => false),
  );
  if (emptied) return;
  for (const name of [location, ...BESIDE.map((suffix) => `${location}${suffix}`)])
    yield* whileHeld(fs.remove(name, { force: true }), {
      platform: process.platform,
      codeOf: platformErrorCode,
    });
});
