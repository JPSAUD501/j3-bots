// SPDX-License-Identifier: AGPL-3.0-or-later
import { BatchRan, WorkStepId } from "@j3-bots/contracts";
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
 * How far a bot's `browser_batch` got, on its work step, so the person sees
 * which of its steps ran, which failed and which did not run (decision
 * 0138). Kept by the session and the call (`browser_batch_runs`), and
 * applied to the step each time the engine writes it (`annotateBatch`,
 * `callSteps.ts`).
 */
export class BrowserBatches extends Context.Service<
  BrowserBatches,
  {
    /** The claimed batch at `place` got as far as `ran`. */
    readonly ran: (place: CallPlace, ran: BatchRan) => Effect.Effect<void>;
  }
>()("@j3-bots/server/turns/BrowserBatches") {}

/**
 * The step with how far its batch got, if it is a batch's step the server
 * saw run; as it is otherwise. For the observer, as it writes a step.
 */
export const annotateBatch = (sql: SqlClient.SqlClient): Annotate => {
  const find = SqlSchema.findOneOption({
    Request: Schema.Struct({ sessionId: SessionRowId, callId: WorkStepId }),
    Result: Schema.Struct({ ran_json: json(BatchRan) }),
    execute: ({ sessionId, callId }) => sql`
      SELECT ran_json FROM browser_batch_runs
      WHERE session_id = ${sessionId} AND call_id = ${callId}
    `,
  });
  return (sessionId, step) => {
    const browser = step.browser;
    if (browser?.action !== "batch") return Effect.succeed(step);
    return Effect.map(find({ sessionId, callId: step.id }), (found) =>
      Option.match(found, {
        onNone: () => step,
        onSome: ({ ran_json }) => ({ ...step, browser: { ...browser, ran: ran_json } }),
      }),
    );
  };
};

const encodeRan = Schema.encodeEffect(json(BatchRan));

export const layer = Layer.effect(
  BrowserBatches,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rewrite = rewriteStep(sql, yield* WorkSteps, annotateBatch(sql));

    const ran = Effect.fn("BrowserBatches.ran")(
      function* (place: CallPlace, ran: BatchRan) {
        yield* sql`
          INSERT INTO browser_batch_runs (session_id, call_id, ran_json)
          VALUES (${place.sessionId}, ${place.callId}, ${yield* encodeRan(ran)})
          ON CONFLICT (session_id, call_id) DO UPDATE SET ran_json = excluded.ran_json
        `;
        yield* rewrite(place);
      },
      sql.withTransaction,
      Effect.orDie,
    );

    return BrowserBatches.of({ ran });
  }),
);
