// SPDX-License-Identifier: AGPL-3.0-or-later
import { AppFields, type AppRecord, AppRecordId, BotAppId, BotId } from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { json, Time, timeText } from "../persistence/columns.ts";
import { fieldsBytes, type StoredRecord } from "./appSchema.ts";

// The records of bot apps, as `bot_app_records` keeps them, for `BotApps`
// (which migrates and restores them) and `AppData` (which writes them). Every
// statement runs in the caller's transaction.

const RecordRow = Schema.Struct({
  id: AppRecordId,
  collection: Schema.String,
  fields_json: json(AppFields),
  rev: Schema.Int,
  created_at: Time,
  updated_at: Time,
  created_by_bot: Schema.NullOr(BotId),
  updated_by_bot: Schema.NullOr(BotId),
});

const toStored = (row: typeof RecordRow.Type): StoredRecord => ({
  id: row.id,
  collection: row.collection,
  fields: row.fields_json,
  rev: row.rev,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  createdBy: row.created_by_bot,
  updatedBy: row.updated_by_bot,
});

/** A record as clients and bots read it. */
export const toAppRecord = (record: StoredRecord): AppRecord => ({
  id: record.id,
  collection: record.collection,
  fields: record.fields,
  rev: record.rev,
  createdAt: record.createdAt,
  updatedAt: record.updatedAt,
  createdBy:
    record.createdBy === null ? { _tag: "operator" } : { _tag: "bot", botId: record.createdBy },
  updatedBy:
    record.updatedBy === null ? { _tag: "operator" } : { _tag: "bot", botId: record.updatedBy },
});

/** Records as a snapshot keeps them, in `bot_app_snapshots.records_json`. */
export const SnapshotRecords = json(
  Schema.Array(
    Schema.Struct({
      id: AppRecordId,
      collection: Schema.String,
      fields: AppFields,
      rev: Schema.Int,
      createdAt: Schema.DateTimeUtcFromString,
      updatedAt: Schema.DateTimeUtcFromString,
      createdBy: Schema.NullOr(BotId),
      updatedBy: Schema.NullOr(BotId),
    }),
  ),
);

const encodeFields = Schema.encodeSync(json(AppFields));

const COLUMNS = `id, collection, fields_json, rev, created_at, updated_at, created_by_bot, updated_by_bot`;

export const appRecords = (sql: SqlClient.SqlClient) => {
  const allRows = SqlSchema.findAll({
    Request: BotAppId,
    Result: RecordRow,
    execute: (appId) =>
      sql`SELECT ${sql.literal(COLUMNS)} FROM bot_app_records WHERE app_id = ${appId}
        ORDER BY created_at, id`,
  });
  const namedRows = SqlSchema.findAll({
    Request: Schema.Struct({ appId: BotAppId, ids: Schema.Array(AppRecordId) }),
    Result: RecordRow,
    execute: ({ appId, ids }) =>
      sql`SELECT ${sql.literal(COLUMNS)} FROM bot_app_records
        WHERE app_id = ${appId} AND ${sql.in("id", ids)}`,
  });
  const countRows = SqlSchema.findAll({
    Request: BotAppId,
    Result: Schema.Struct({ collection: Schema.String, n: Schema.Int }),
    execute: (appId) =>
      sql`SELECT collection, COUNT(*) AS n FROM bot_app_records WHERE app_id = ${appId}
        GROUP BY collection`,
  });

  const put = (appId: BotAppId, record: StoredRecord) =>
    sql`
      INSERT INTO bot_app_records (
        app_id, id, collection, fields_json, bytes, rev, created_at, updated_at, created_by_bot,
        updated_by_bot
      ) VALUES (
        ${appId}, ${record.id}, ${record.collection}, ${encodeFields(record.fields)},
        ${fieldsBytes(record.fields)}, ${record.rev}, ${timeText(record.createdAt)},
        ${timeText(record.updatedAt)}, ${record.createdBy}, ${record.updatedBy}
      )
      ON CONFLICT (app_id, id) DO UPDATE SET
        collection = excluded.collection, fields_json = excluded.fields_json,
        bytes = excluded.bytes, rev = excluded.rev, updated_at = excluded.updated_at,
        updated_by_bot = excluded.updated_by_bot
    `.pipe(Effect.orDie);

  return {
    /** Every record of the app, oldest first. */
    all: (appId: BotAppId) =>
      allRows(appId).pipe(
        Effect.orDie,
        Effect.map((rows) => rows.map(toStored)),
      ),
    /** The records among `ids` the app has. */
    named: (appId: BotAppId, ids: ReadonlyArray<AppRecordId>) =>
      ids.length === 0
        ? Effect.succeed<ReadonlyArray<StoredRecord>>([])
        : namedRows({ appId, ids }).pipe(
            Effect.orDie,
            Effect.map((rows) => rows.map(toStored)),
          ),
    /** How many records each of the app's collections holds. */
    counts: (appId: BotAppId) =>
      countRows(appId).pipe(
        Effect.orDie,
        Effect.map((rows) => new Map(rows.map((row) => [row.collection, row.n]))),
      ),
    put,
    remove: (appId: BotAppId, id: AppRecordId) =>
      sql`DELETE FROM bot_app_records WHERE app_id = ${appId} AND id = ${id}`.pipe(Effect.orDie),
    /** Makes the app's records exactly `records`, and its weight theirs. */
    replace: Effect.fn("appRecords.replace")(function* (
      appId: BotAppId,
      records: ReadonlyArray<StoredRecord>,
    ) {
      yield* sql`DELETE FROM bot_app_records WHERE app_id = ${appId}`.pipe(Effect.orDie);
      for (const record of records) yield* put(appId, record);
      const bytes = records.reduce((sum, record) => sum + fieldsBytes(record.fields), 0);
      yield* sql`UPDATE bot_apps SET data_bytes = ${bytes} WHERE id = ${appId}`.pipe(Effect.orDie);
      return bytes;
    }),
  };
};
