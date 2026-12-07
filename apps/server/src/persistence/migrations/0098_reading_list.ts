// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// The reading list (decision 0159): pages the person keeps to read later, one
// row each, an address at most once. `added_at` orders it, the last added
// first; `read_at` is set once the page is marked read.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE reading_list (
      id TEXT PRIMARY KEY,
      url TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      added_at TEXT NOT NULL,
      read_at TEXT
    )
  `;
});
