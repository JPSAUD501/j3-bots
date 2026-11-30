// SPDX-License-Identifier: AGPL-3.0-or-later
import { StepComputer, type WorkStep, WorkStepId } from "@j3-bots/contracts";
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

/** The most characters a step's progress keeps, as a connector step's. */
const MAX_PROGRESS = 200;

/**
 * What a bot's call to a computer did there, on its work step, so the person
 * sees what a bot ran or touched on their computer (decision 0143): the
 * action, the computer, the command or the path, and for a command, how it
 * ended and the end of its output; while it runs, the last line it wrote.
 * Kept by the session and the call (`computer_steps`), and applied to the
 * step each time the engine writes it (`annotateComputer`, `callSteps.ts`).
 */
export class ComputerSteps extends Context.Service<
  ComputerSteps,
  {
    /** What the claimed call at `place` did, or is doing, on the computer. */
    readonly told: (place: CallPlace, computer: StepComputer) => Effect.Effect<void>;
    /** What the running command at `place` wrote last, on one line. */
    readonly progress: (place: CallPlace, text: string) => Effect.Effect<void>;
  }
>()("@j3-bots/server/turns/ComputerSteps") {}

const Annotation = Schema.Struct({
  computer_json: json(StepComputer),
  progress: Schema.NullOr(Schema.String),
});

const applied = (step: WorkStep, annotation: typeof Annotation.Type): WorkStep => {
  const { progress: _, ...rest } = step;
  return {
    ...rest,
    computer: annotation.computer_json,
    // Only while it runs: a finished step says how it ended.
    ...(step.status === "running" && annotation.progress !== null
      ? { progress: annotation.progress }
      : {}),
  };
};

/**
 * The step with what the computer answered, if it is a computer step a call
 * told; as it is otherwise. For the observer, as it writes a step.
 */
export const annotateComputer = (sql: SqlClient.SqlClient): Annotate => {
  const find = SqlSchema.findOneOption({
    Request: Schema.Struct({ sessionId: SessionRowId, callId: WorkStepId }),
    Result: Annotation,
    execute: ({ sessionId, callId }) => sql`
      SELECT computer_json, progress FROM computer_steps
      WHERE session_id = ${sessionId} AND call_id = ${callId}
    `,
  });
  return (sessionId, step) =>
    step.kind !== "tool" || step.tool !== "computer"
      ? Effect.succeed(step)
      : Effect.map(find({ sessionId, callId: step.id }), (found) =>
          Option.match(found, {
            onNone: () => step,
            onSome: (annotation) => applied(step, annotation),
          }),
        );
};

const encodeComputer = Schema.encodeEffect(json(StepComputer));

/** A line of output as a step's progress shows it: its last line with words, spaces made one. */
const lastLine = (text: string): string => {
  const lines = text.split(/\r?\n|\r/u).map((line) => line.replace(/\s+/gu, " ").trim());
  const last = lines.findLast((line) => line !== "") ?? "";
  return last.slice(0, MAX_PROGRESS);
};

export const layer = Layer.effect(
  ComputerSteps,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rewrite = rewriteStep(sql, yield* WorkSteps, annotateComputer(sql));

    const told = Effect.fn("ComputerSteps.told")(
      function* (place: CallPlace, computer: StepComputer) {
        yield* sql`
          INSERT INTO computer_steps (session_id, call_id, computer_json, progress)
          VALUES (${place.sessionId}, ${place.callId}, ${yield* encodeComputer(computer)}, NULL)
          ON CONFLICT (session_id, call_id) DO UPDATE SET computer_json = excluded.computer_json
        `;
        yield* rewrite(place);
      },
      sql.withTransaction,
      Effect.orDie,
    );

    const progress = Effect.fn("ComputerSteps.progress")(
      function* (place: CallPlace, text: string) {
        const line = lastLine(text);
        if (line === "") return;
        const updated = yield* sql`
          UPDATE computer_steps SET progress = ${line}
          WHERE session_id = ${place.sessionId} AND call_id = ${place.callId}
          RETURNING call_id
        `;
        if (updated.length > 0) yield* rewrite(place);
      },
      sql.withTransaction,
      Effect.orDie,
    );

    return ComputerSteps.of({ told, progress });
  }),
);
