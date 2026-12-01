// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Every bot may use each computer whose link is on (decision 0148), so the
// bots a computer let use it are kept no longer, nor their index.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`DROP TABLE computer_bots`;
});
