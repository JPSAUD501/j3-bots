// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// What usage data last told of what went wrong, and how much of it that day
// (`telemetry/Problems.ts`): a server that crashes in a loop starts again each
// time, and still tells its crash no more often than any other error.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE telemetry_install ADD COLUMN problems_json TEXT`;
});
