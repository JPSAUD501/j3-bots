// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// A bot's temperament (decision 0189), as the bot set it from its job: a
// level of energy, curiosity and warmth, as JSON. Null until the bot has set
// it, and again once its job changes, until it sets it anew.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE bots ADD COLUMN temperament_json TEXT`;
});
