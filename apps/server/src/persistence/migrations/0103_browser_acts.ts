// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// What a bot's browser actions did, as their hosts told (`BrowserActDid`): the
// element by its name, the option chosen, the key pressed. One row for the
// action of a `browser_act` call (`step` 0), one for each action of a
// `browser_batch` that ran (`step` from 1). Kept by the engine session and the
// call, which is its work step's id, and applied to the step each time the
// engine writes it, as `browser_batch_runs` is. It goes with the session.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE browser_acts (
      session_id TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
      call_id TEXT NOT NULL,
      step INTEGER NOT NULL CHECK (step >= 0),
      did_json TEXT NOT NULL,
      PRIMARY KEY (session_id, call_id, step)
    )
  `;
});
