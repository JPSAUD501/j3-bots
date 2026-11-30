// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Cards (decision 0146): a record of their own kind, whose one sealed field,
// `card`, holds the card's values. SQLite cannot change a column's check in
// place, so the kind moves to a column with the new check, as
// `0004_addresses` moved it.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    ALTER TABLE records ADD COLUMN record_kind TEXT NOT NULL DEFAULT 'login' CHECK (
      record_kind IN ('login', 'value', 'address', 'card', 'connector')
    )
  `;
  yield* sql`UPDATE records SET record_kind = kind`;
  yield* sql`ALTER TABLE records DROP COLUMN kind`;
  yield* sql`ALTER TABLE records RENAME COLUMN record_kind TO kind`;
});
