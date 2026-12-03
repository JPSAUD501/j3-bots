// SPDX-License-Identifier: AGPL-3.0-or-later
import { CacheStorage, LocalStorageError } from "@j3-bots/client-runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import type { SqlDatabase, SqlTransaction } from "./storage.ts";

// The cache in a SQLite database file of its own, in the app's private
// storage, apart from the drafts and unsent messages: one row per record,
// with the pairing that wrote it, its size and when, which `list` reads
// without the values.

const SCHEMA_VERSION = 1;

const migrate = async (sql: SqlTransaction) => {
  const [row] = await sql.all("PRAGMA user_version");
  const version = Schema.decodeUnknownOption(Schema.Struct({ user_version: Schema.Number }))(row);
  if (Option.exists(version, ({ user_version }) => user_version >= SCHEMA_VERSION)) return;
  await sql.run(
    `CREATE TABLE IF NOT EXISTS cache (
       key TEXT PRIMARY KEY,
       owner TEXT NOT NULL,
       value TEXT NOT NULL,
       size INTEGER NOT NULL,
       saved_at INTEGER NOT NULL
     ) WITHOUT ROWID`,
  );
  await sql.run(`PRAGMA user_version = ${SCHEMA_VERSION}`);
};

const decodeRecord = Schema.decodeUnknownOption(
  Schema.Struct({ owner: Schema.String, value: Schema.String }),
);
const decodeInfo = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      key: Schema.String,
      owner: Schema.String,
      size: Schema.Number,
      saved_at: Schema.Number,
    }),
  ),
);

/**
 * The cache over `database`, a connection of its own. Its transactions run
 * one at a time, so a statement of one never runs inside another's.
 */
export const makeCacheStorage = (database: SqlDatabase): CacheStorage["Service"] => {
  const oneAtATime = Semaphore.makeUnsafe(1);
  const run = <A>(
    operation: LocalStorageError["operation"],
    work: (sql: SqlTransaction) => Promise<A>,
  ) =>
    oneAtATime.withPermits(1)(
      Effect.tryPromise({
        try: () =>
          database.transaction(async (sql) => {
            await migrate(sql);
            return work(sql);
          }),
        catch: () => new LocalStorageError({ operation }),
      }),
    );
  return CacheStorage.of({
    read: Effect.fn("CacheStorage.read")((key: string) =>
      run("read", async (sql) => {
        const [row] = await sql.all("SELECT owner, value FROM cache WHERE key = ?", [key]);
        return Option.getOrNull(decodeRecord(row));
      }),
    ),
    write: Effect.fn("CacheStorage.write")(function* (key: string, owner: string, value: string) {
      const savedAt = yield* Clock.currentTimeMillis;
      yield* run("write", (sql) =>
        sql.run(
          "INSERT OR REPLACE INTO cache (key, owner, value, size, saved_at) VALUES (?, ?, ?, ?, ?)",
          [key, owner, value, value.length, savedAt],
        ),
      );
    }),
    list: run("read", async (sql) =>
      decodeInfo(await sql.all("SELECT key, owner, size, saved_at FROM cache")).map(
        ({ key, owner, size, saved_at }) => ({ key, owner, size, savedAt: saved_at }),
      ),
    ),
    remove: Effect.fn("CacheStorage.remove")((keys: ReadonlyArray<string>) =>
      run("remove", async (sql) => {
        for (const key of keys) await sql.run("DELETE FROM cache WHERE key = ?", [key]);
      }),
    ),
    clear: run("remove", (sql) => sql.run("DELETE FROM cache")),
  });
};
