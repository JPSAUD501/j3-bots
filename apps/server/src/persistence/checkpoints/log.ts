// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";

/** SQLite's page, which the database never set otherwise. */
export const PAGE_BYTES = 4096;

/**
 * How many pages the log holds before it is moved into the database: 16 MB,
 * four times SQLite's own, since each new start of the log keeps the database
 * waiting for the disk once.
 */
export const MOVE_AT = 4_000;

const LogState = Schema.Struct({ log: Schema.Int, checkpointed: Schema.Int });

/** The pages in the log, and how many of them the database has too. Asking moves nothing. */
export const logState = (sql: SqlClient.SqlClient) =>
  SqlSchema.findOne({
    Request: Schema.Void,
    Result: LogState,
    execute: () => sql`PRAGMA wal_checkpoint(NOOP)`,
  })(undefined);
