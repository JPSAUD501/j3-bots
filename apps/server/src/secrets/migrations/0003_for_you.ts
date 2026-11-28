// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// A login for the person (decision 0114): the desktop's browser fills it for
// them when they ask, apart from which bots may use it. Every secret saved
// before is not: the person turns it on.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    ALTER TABLE records ADD COLUMN for_you INTEGER NOT NULL DEFAULT 0 CHECK (for_you IN (0, 1))
  `;
});
