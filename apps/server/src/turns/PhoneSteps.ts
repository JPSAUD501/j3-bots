// SPDX-License-Identifier: AGPL-3.0-or-later
import { StepPhone, WorkStepId } from "@j3-bots/contracts";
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
 * What a bot's call to the phone did there, on its work step, so the person
 * sees what a bot read on their phone or wrote to it (decision 0131): the
 * action, the phone, what it was about and how many, as the phone answered.
 * Kept by the session and the call (`phone_steps`), and applied to the step
 * each time the engine writes it (`annotatePhone`, `callSteps.ts`).
 */
export class PhoneSteps extends Context.Service<
  PhoneSteps,
  {
    /** What the claimed call at `place` did on the phone. */
    readonly told: (place: CallPlace, phone: StepPhone) => Effect.Effect<void>;
  }
>()("@j3-bots/server/turns/PhoneSteps") {}

/**
 * The step with what the phone answered, if it is a phone step a call told;
 * as it is otherwise. For the observer, as it writes a step.
 */
export const annotatePhone = (sql: SqlClient.SqlClient): Annotate => {
  const find = SqlSchema.findOneOption({
    Request: Schema.Struct({ sessionId: SessionRowId, callId: WorkStepId }),
    Result: Schema.Struct({ phone_json: json(StepPhone) }),
    execute: ({ sessionId, callId }) => sql`
      SELECT phone_json FROM phone_steps WHERE session_id = ${sessionId} AND call_id = ${callId}
    `,
  });
  return (sessionId, step) =>
    step.kind !== "tool" || step.tool !== "phone"
      ? Effect.succeed(step)
      : Effect.map(find({ sessionId, callId: step.id }), (found) =>
          Option.match(found, {
            onNone: () => step,
            onSome: ({ phone_json }) => ({ ...step, phone: phone_json }),
          }),
        );
};

const encodePhone = Schema.encodeEffect(json(StepPhone));

export const layer = Layer.effect(
  PhoneSteps,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rewrite = rewriteStep(sql, yield* WorkSteps, annotatePhone(sql));

    const told = Effect.fn("PhoneSteps.told")(
      function* (place: CallPlace, phone: StepPhone) {
        yield* sql`
          INSERT INTO phone_steps (session_id, call_id, phone_json)
          VALUES (${place.sessionId}, ${place.callId}, ${yield* encodePhone(phone)})
          ON CONFLICT (session_id, call_id) DO UPDATE SET phone_json = excluded.phone_json
        `;
        yield* rewrite(place);
      },
      sql.withTransaction,
      Effect.orDie,
    );

    return PhoneSteps.of({ told });
  }),
);
