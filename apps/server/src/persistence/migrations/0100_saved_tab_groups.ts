// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// The person's saved tab groups (decision 0174): each one's name, color and
// tabs, in the order they were saved. The tabs are kept whole, as JSON, since
// a group is only ever read and written whole.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE saved_tab_groups (
      id TEXT PRIMARY KEY,
      position INTEGER NOT NULL,
      title TEXT NOT NULL,
      color TEXT NOT NULL,
      tabs_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;
  yield* sql`CREATE INDEX saved_tab_groups_by_position ON saved_tab_groups (position)`;
});
