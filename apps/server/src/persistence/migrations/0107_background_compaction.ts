// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Whether a bot's harness compacts its context in the background as it nears
// its limit (decision 0191): on for every server, as it is for a new one.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    ALTER TABLE settings ADD COLUMN background_compaction INTEGER NOT NULL DEFAULT 1
      CHECK (background_compaction IN (0, 1))
  `;
});
