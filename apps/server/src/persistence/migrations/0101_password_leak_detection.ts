// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Whether the person's passwords are checked against the leaked passwords
// service (decision 0176): on for every server, as Chrome's "Warn you if
// passwords are exposed in a data breach" is.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    ALTER TABLE settings ADD COLUMN password_leak_detection INTEGER NOT NULL DEFAULT 1
      CHECK (password_leak_detection IN (0, 1))
  `;
});
