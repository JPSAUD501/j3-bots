// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// A linked browser's bookmarks paired with J3 Bots' (decision 0171): for each
// link that keeps them in step, each of the browser's bookmarks and folders
// with the bookmark it stands for, and what the two agreed on last: the
// folder, the place there, the title and the address. A bookmark removed on
// one side keeps its pair until the other side's is removed too, so it is
// never taken for one that is new; that is why `bookmark_id` names no row.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE linked_bookmarks (
      link TEXT NOT NULL,
      browser_id TEXT NOT NULL,
      bookmark_id TEXT NOT NULL,
      parent_id TEXT NOT NULL,
      position INTEGER NOT NULL,
      title TEXT NOT NULL,
      url TEXT,
      PRIMARY KEY (link, browser_id)
    )
  `;
});
