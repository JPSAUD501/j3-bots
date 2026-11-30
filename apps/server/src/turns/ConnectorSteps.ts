// SPDX-License-Identifier: AGPL-3.0-or-later
import { ConnectorId, Label, type WorkStep, WorkStepId } from "@j3-bots/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { json } from "../persistence/columns.ts";
import { type Annotate, type CallPlace, rewriteStep } from "./callSteps.ts";
import { SessionRowId } from "./model.ts";
import { WorkSteps } from "./WorkSteps.ts";

/**
 * What J3 Bots adds to the work step of a bot's call to a connector's tool:
 * which connector it is, the tool's `_meta.ui` (MCP Apps), and while the
 * call runs, how far it got. A step that loads a connector's skill gets the
 * connector too, and its skill names the connector as the operator does.
 * Kept by the session and the call (`connector_steps`), and applied to the
 * step each time the engine writes it (`annotate`, `callSteps.ts`).
 */

export class ConnectorSteps extends Context.Service<
  ConnectorSteps,
  {
    /** The call to a tool of `connectorId` goes out; `ui` is the tool's `_meta.ui`. */
    readonly started: (
      place: CallPlace,
      call: { readonly connectorId: ConnectorId; readonly ui: Schema.JsonObject | null },
    ) => Effect.Effect<void>;
    /** What the call last said of how far it got, on one line. */
    readonly progress: (place: CallPlace, text: string) => Effect.Effect<void>;
  }
>()("@j3-bots/server/turns/ConnectorSteps") {}

/** The most characters a step's progress keeps. */
const MAX_PROGRESS = 200;

const Annotation = Schema.Struct({
  connector_id: ConnectorId,
  ui_json: Schema.NullOr(json(Schema.JsonObject)),
  progress: Schema.NullOr(Schema.String),
  /** The connector's name now; null once it is removed. */
  connector_name: Schema.NullOr(Label),
});
type Annotation = typeof Annotation.Type;

const applied = (step: WorkStep, annotation: Annotation): WorkStep => {
  const { progress: _, ...rest } = step;
  return {
    ...rest,
    connector: { connectorId: annotation.connector_id, ui: annotation.ui_json },
    ...(step.skill !== undefined && annotation.connector_name !== null
      ? { skill: { ...step.skill, connector: annotation.connector_name } }
      : {}),
    // Only while it runs: a finished step says how it ended.
    ...(step.status === "running" && annotation.progress !== null
      ? { progress: annotation.progress }
      : {}),
  };
};

/**
 * The step with what J3 Bots added to it, if it is a connector's call it
 * annotated; as it is otherwise. For the observer, as it writes a step.
 */
export const annotate = (sql: SqlClient.SqlClient): Annotate => {
  const find = SqlSchema.findOneOption({
    Request: Schema.Struct({ sessionId: SessionRowId, callId: WorkStepId }),
    Result: Annotation,
    execute: ({ sessionId, callId }) => sql`
      SELECT s.connector_id, s.ui_json, s.progress, c.name AS connector_name
      FROM connector_steps s LEFT JOIN connectors c ON c.id = s.connector_id
      WHERE s.session_id = ${sessionId} AND s.call_id = ${callId}
    `,
  });
  return (sessionId, step) =>
    step.kind !== "tool" || (step.tool !== "connector" && step.tool !== "connector-skill")
      ? Effect.succeed(step)
      : Effect.map(find({ sessionId, callId: step.id }), (found) =>
          Option.match(found, { onNone: () => step, onSome: (a) => applied(step, a) }),
        );
};

const encodeUi = Schema.encodeEffect(json(Schema.JsonObject));

export const layer = Layer.effect(
  ConnectorSteps,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const workSteps = yield* WorkSteps;
    /** Applies what is kept for the call to its step, if the engine wrote it already. */
    const rewrite = rewriteStep(sql, workSteps, annotate(sql));

    const started = Effect.fn("ConnectorSteps.started")(
      function* (
        place: CallPlace,
        call: { readonly connectorId: ConnectorId; readonly ui: Schema.JsonObject | null },
      ) {
        const ui = call.ui === null ? null : yield* encodeUi(call.ui);
        yield* sql`
          INSERT INTO connector_steps (session_id, call_id, connector_id, ui_json, progress)
          VALUES (${place.sessionId}, ${place.callId}, ${call.connectorId}, ${ui}, NULL)
          ON CONFLICT (session_id, call_id) DO UPDATE SET
            connector_id = excluded.connector_id, ui_json = excluded.ui_json
        `;
        yield* rewrite(place);
      },
      sql.withTransaction,
      Effect.orDie,
    );

    const progress = Effect.fn("ConnectorSteps.progress")(
      function* (place: CallPlace, text: string) {
        const line = text.replace(/\s+/gu, " ").trim().slice(0, MAX_PROGRESS);
        if (line === "") return;
        const updated = yield* sql`
          UPDATE connector_steps SET progress = ${line}
          WHERE session_id = ${place.sessionId} AND call_id = ${place.callId}
          RETURNING call_id
        `;
        if (updated.length > 0) yield* rewrite(place);
      },
      sql.withTransaction,
      Effect.orDie,
    );

    return ConnectorSteps.of({ started, progress });
  }),
);
