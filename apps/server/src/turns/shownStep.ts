// SPDX-License-Identifier: AGPL-3.0-or-later
import { EntryId, WorkStep } from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { json } from "../persistence/columns.ts";

/**
 * The order that puts first the step that says what a work fold's work is
 * doing or did: one still running, since steps run in parallel and a later
 * one may finish first; then one that is not housekeeping, looking in on a
 * background task, which a turn often ends with; then the newest.
 */
const SHOWN_FIRST = `
  json_extract(step_json, '$.status') = 'running' DESC,
  coalesce(json_extract(step_json, '$.tool'), '') = 'task-status' ASC,
  position DESC
`;

/**
 * The step that says what each of many work folds' work is doing or did
 * (`SHOWN_FIRST`), in one query; a fold with no step has none. Both the
 * roster's preview and a working bot's state show it.
 */
export const shownSteps = (sql: SqlClient.SqlClient) => {
  const rows = SqlSchema.findAll({
    Request: Schema.Array(EntryId),
    Result: Schema.Struct({ entry_id: EntryId, step_json: json(WorkStep) }),
    execute: (entryIds) => sql`
      SELECT entry_id, step_json FROM (
        SELECT entry_id, step_json,
          ROW_NUMBER() OVER (PARTITION BY entry_id ORDER BY ${sql.literal(SHOWN_FIRST)}) AS place
        FROM work_steps WHERE ${sql.in("entry_id", entryIds)}
      )
      WHERE place = 1
    `,
  });
  return (entryIds: ReadonlyArray<EntryId>): Effect.Effect<ReadonlyMap<EntryId, WorkStep>> =>
    entryIds.length === 0
      ? Effect.succeed(new Map())
      : rows(entryIds).pipe(
          Effect.map((found) => new Map(found.map((row) => [row.entry_id, row.step_json]))),
          Effect.orDie,
        );
};
