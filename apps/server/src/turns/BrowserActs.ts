// SPDX-License-Identifier: AGPL-3.0-or-later
import { BrowserActDid, type StepBrowser, WorkStepId } from "@j3-bots/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { json } from "../persistence/columns.ts";
import { type Annotate, type CallPlace, rewriteStep } from "./callSteps.ts";
import { SessionRowId } from "./model.ts";
import { WorkSteps } from "./WorkSteps.ts";

/**
 * What one action of a call did, as its host told: `step` 0 for the action
 * of a `browser_act` call, from 1 for the actions of a `browser_batch`, by
 * their place in it.
 */
export interface ActDid {
  readonly step: number;
  readonly did: BrowserActDid;
}

/**
 * What a bot's browser actions did, on their work steps, so the person reads
 * what each did to which element: "Checked “Direct flights only”" rather than
 * "Clicked on the page" (docs/product/experience.md, "Watching the bot's
 * browser"). Kept by the session and the call (`browser_acts`), and applied
 * to the step each time the engine writes it (`annotateActs`, `callSteps.ts`).
 */
export class BrowserActs extends Context.Service<
  BrowserActs,
  {
    /** The claimed call at `place` did `acts`. */
    readonly did: (place: CallPlace, acts: ReadonlyArray<ActDid>) => Effect.Effect<void>;
  }
>()("@j3-bots/server/turns/BrowserActs") {}

/** The actions whose step may say what they did: `browser_act`'s, and a batch. */
const ACTED = new Set<StepBrowser["action"]>([
  "click",
  "type",
  "hover",
  "select",
  "drag",
  "upload",
  "press",
  "scroll",
  "batch",
]);

/** `browser` with what its actions did, each where it was kept. */
const withDid = (browser: StepBrowser, kept: ReadonlyMap<number, BrowserActDid>): StepBrowser => {
  if (browser.action !== "batch") {
    const did = kept.get(0);
    return did === undefined ? browser : { ...browser, did };
  }
  const steps = browser.steps;
  if (steps === undefined) return browser;
  const [first, ...rest] = steps.map((step, i) => {
    const did = kept.get(i + 1);
    return did === undefined ? step : { ...step, did };
  });
  return first === undefined ? browser : { ...browser, steps: [first, ...rest] };
};

/**
 * The step with what its actions did, if it is a browser action's step the
 * server saw run; as it is otherwise. For the observer, as it writes a step.
 */
export const annotateActs = (sql: SqlClient.SqlClient): Annotate => {
  const find = SqlSchema.findAll({
    Request: Schema.Struct({ sessionId: SessionRowId, callId: WorkStepId }),
    Result: Schema.Struct({ step: Schema.Int, did_json: json(BrowserActDid) }),
    execute: ({ sessionId, callId }) => sql`
      SELECT step, did_json FROM browser_acts
      WHERE session_id = ${sessionId} AND call_id = ${callId}
    `,
  });
  return (sessionId, step) => {
    const browser = step.browser;
    if (browser === undefined || !ACTED.has(browser.action)) return Effect.succeed(step);
    return Effect.map(find({ sessionId, callId: step.id }), (rows) =>
      rows.length === 0
        ? step
        : {
            ...step,
            browser: withDid(browser, new Map(rows.map((row) => [row.step, row.did_json]))),
          },
    );
  };
};

const encodeDid = Schema.encodeEffect(json(BrowserActDid));

export const layer = Layer.effect(
  BrowserActs,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rewrite = rewriteStep(sql, yield* WorkSteps, annotateActs(sql));

    const did = Effect.fn("BrowserActs.did")(
      function* (place: CallPlace, acts: ReadonlyArray<ActDid>) {
        if (acts.length === 0) return;
        for (const act of acts) {
          yield* sql`
            INSERT INTO browser_acts (session_id, call_id, step, did_json)
            VALUES (${place.sessionId}, ${place.callId}, ${act.step}, ${yield* encodeDid(act.did)})
            ON CONFLICT (session_id, call_id, step) DO UPDATE SET did_json = excluded.did_json
          `;
        }
        yield* rewrite(place);
      },
      sql.withTransaction,
      Effect.orDie,
    );

    return BrowserActs.of({ did });
  }),
);
