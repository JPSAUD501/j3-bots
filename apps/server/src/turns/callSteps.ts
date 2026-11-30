// SPDX-License-Identifier: AGPL-3.0-or-later
import { EntryId, WorkStep } from "@j3-bots/contracts";
import type { TurnId } from "@j3-bots/engine-t3";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import * as SqlSchema from "effect/sql/SqlSchema";
import { json } from "../persistence/columns.ts";
import type { SessionRowId } from "./model.ts";
import type { WorkSteps } from "./WorkSteps.ts";

// What J3 Bots adds to the work step of a bot's call to one of its tools,
// once the call is claimed for its turn: a connector's (`ConnectorSteps`),
// the phone's (`PhoneSteps`) or a computer's (`ComputerSteps`). The engine writes the step itself, as the call
// starts and ends, under the engine's id of the call, which the claim names.
// So what is added is kept by the session and the call, applied to the step
// as it is now, and applied again each time the engine writes the step.

/** Where a claimed call is: its session, its turn, and the engine's id of the call, which is its step's. */
export interface CallPlace {
  readonly sessionId: SessionRowId;
  readonly turnId: TurnId;
  readonly callId: string;
}

/** A step with what J3 Bots added to it, as it is otherwise. */
export type Annotate = (
  sessionId: SessionRowId,
  step: WorkStep,
) => Effect.Effect<WorkStep, SqlError.SqlError | Schema.SchemaError>;

const StepRow = Schema.Struct({ entry_id: EntryId, step_json: json(WorkStep) });
const encodeStep = Schema.encodeEffect(json(WorkStep));

/**
 * Applies what `annotate` adds to the step of the call at `place`, if the
 * engine wrote it already, and tells the fold's followers. In the caller's
 * transaction.
 */
export const rewriteStep = (
  sql: SqlClient.SqlClient,
  workSteps: WorkSteps["Service"],
  annotate: Annotate,
) => {
  const stepOf = SqlSchema.findOneOption({
    Request: Schema.Struct({
      sessionId: Schema.String,
      turnId: Schema.String,
      callId: Schema.String,
    }),
    Result: StepRow,
    execute: ({ sessionId, turnId, callId }) => sql`
      SELECT s.entry_id, s.step_json FROM work_steps s
      JOIN turns t ON t.work_fold_entry_id = s.entry_id
      WHERE t.session_id = ${sessionId} AND t.engine_turn_id = ${turnId}
        AND s.step_id = ${callId}
    `,
  });
  return Effect.fnUntraced(function* (place: CallPlace) {
    const found = yield* stepOf(place);
    if (Option.isNone(found)) return;
    const step = yield* annotate(place.sessionId, found.value.step_json);
    yield* sql`
      UPDATE work_steps SET step_json = ${yield* encodeStep(step)}
      WHERE entry_id = ${found.value.entry_id} AND step_id = ${step.id}
    `;
    yield* sql.afterCommit(workSteps.changed(found.value.entry_id, step));
  });
};
