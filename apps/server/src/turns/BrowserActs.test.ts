// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import { type StepBrowser, type WorkStep, WorkStepId } from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestDatabase from "../testing/database.ts";
import { annotateActs } from "./BrowserActs.ts";
import { SessionRowId } from "./model.ts";

const now = "2026-12-10T09:00:00.000Z";
const session = SessionRowId.make("session-1");

const stepOf = (id: string, browser: StepBrowser): WorkStep => ({
  id: WorkStepId.make(id),
  kind: "tool",
  tool: "browser",
  browser,
  label: "Used the browser",
  status: "completed",
  startedAt: DateTime.makeUnsafe(now),
  finishedAt: DateTime.makeUnsafe(now),
});

const checked = { target: { role: "checkbox", name: "Direct only", checked: true } };
const typed = { target: { role: "textbox", name: "Email" } };

it.layer(TestDatabase.layer)("annotateActs", (it) => {
  it.effect("puts what each action did on its step: an act's own, a batch's by its place", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`
        INSERT INTO bots (
          id, name, title, avatar_shape, avatar_color, job, provider_id, model_id,
          permission_mode, workspace_path, created_at, updated_at
        ) VALUES (
          'wren', 'Wren', '', 'dome', 'sky', '', 'claude', 'haiku', 'auto', '/bots/wren',
          ${now}, ${now}
        )
      `;
      yield* sql`
        INSERT INTO sessions (id, bot_id, purpose, prompt_version, created_at)
        VALUES (${session}, 'wren', 'main', '0.3', ${now})
      `;
      yield* sql`
        INSERT INTO browser_acts (session_id, call_id, step, did_json) VALUES
          (${session}, 'click', 0, ${JSON.stringify(checked)}),
          (${session}, 'batch', 1, ${JSON.stringify(typed)}),
          (${session}, 'batch', 3, ${JSON.stringify(checked)})
      `;
      const annotate = annotateActs(sql);

      const click = yield* annotate(session, stepOf("click", { action: "click" }));
      assert.deepStrictEqual(click.browser, { action: "click", did: checked });

      // The second step, a wait, did nothing to name; the first and third say what they did.
      const batch = yield* annotate(
        session,
        stepOf("batch", {
          action: "batch",
          steps: [{ action: "type" }, { action: "wait" }, { action: "click" }],
        }),
      );
      assert.deepStrictEqual(batch.browser?.steps, [
        { action: "type", did: typed },
        { action: "wait" },
        { action: "click", did: checked },
      ]);

      // A step whose call kept nothing stays as the engine wrote it.
      const other = stepOf("other", { action: "click" });
      assert.deepStrictEqual(yield* annotate(session, other), other);
    }),
  );
});
