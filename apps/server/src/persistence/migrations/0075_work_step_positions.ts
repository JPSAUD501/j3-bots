// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// A fold's steps by their order, newest first: a step written finds its place
// after the last one, and the run its turn is on from the latest step before
// it, without reading the others.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE INDEX work_steps_position ON work_steps (entry_id, position)`;
});
