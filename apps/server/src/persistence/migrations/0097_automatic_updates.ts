// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Whether the server updates itself to a verified, newer release on its
// channel once no bot has work running (decision 0158): on for every server,
// the ones already installed included, as the owner asked updates to be.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    ALTER TABLE settings ADD COLUMN automatic_updates INTEGER NOT NULL DEFAULT 1
      CHECK (automatic_updates IN (0, 1))
  `;
});
