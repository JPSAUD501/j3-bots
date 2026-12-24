// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// How many problems (errors, crashes, engines that ended) usage data told on
// the last UTC day it told one: a server that crashes in a loop starts again
// each time, and still tells no more than a day may.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE telemetry_install ADD COLUMN problem_day TEXT`;
  yield* sql`ALTER TABLE telemetry_install ADD COLUMN problems INTEGER NOT NULL DEFAULT 0`;
});
