// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Password Checkup (decision 0176): whether a login's password was found in a
// data breach, and when that was checked. Only the result: no hash of the
// password. `password_nonce` is the nonce its password was sealed under when
// it was checked, so a result outlives no change of the password: each write
// of a sealed value takes a new random nonce.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE checkups (
      record_id TEXT PRIMARY KEY REFERENCES records (id) ON DELETE CASCADE,
      password_nonce TEXT NOT NULL,
      leaked INTEGER NOT NULL CHECK (leaked IN (0, 1)),
      checked_at TEXT NOT NULL
    )
  `;
});
