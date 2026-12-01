// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Every bot may use each phone whose link is on, for whatever Android lets
// the app do there (decision 0148), so the abilities a phone turned on and
// the bots that could use each are kept no longer, nor their index.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`DROP TABLE phone_ability_bots`;
  yield* sql`DROP TABLE phone_abilities`;
});
