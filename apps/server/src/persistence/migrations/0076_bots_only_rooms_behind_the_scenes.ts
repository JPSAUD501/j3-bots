// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// A room the operator is not in goes behind the scenes by default. A room of
// bots only that a bot left in the list follows it, as `start_room` now
// leaves one; one the operator showed or hid stays as they chose.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    UPDATE rooms SET hidden = 1
    WHERE bots_only = 1 AND hidden = 0 AND visibility_by_operator = 0
  `;
});
