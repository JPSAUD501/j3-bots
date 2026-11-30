// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// How far a bot's `browser_batch` got (decision 0138): how many of its
// steps finished, and why the next one did not when it stopped short. Kept
// by the engine session and the call, which is its work step's id: the
// engine writes the step again as it ends, and this is applied to it each
// time, as `phone_steps` is. It goes with the session.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE browser_batch_runs (
      session_id TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
      call_id TEXT NOT NULL,
      ran_json TEXT NOT NULL,
      PRIMARY KEY (session_id, call_id)
    )
  `;
});
