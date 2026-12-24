// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// What a person's use of a shared tab leaves pending, which a restart of the
// server must not drop.
//
// `browser_turned_away` is each session an action of which the person's hold on
// a tab kept from running, and that was told a turn comes to it once they are
// done there, one row for each such tab: the promise is stored before it is
// made. `at` is in milliseconds.
//
// `browser_tabs.waits_for` is the device the person asked the bots to wait
// for them from ("Wait for me"), while they have not said to go on.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE browser_turned_away (
      session_id TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
      tab_ref TEXT NOT NULL,
      at INTEGER NOT NULL,
      PRIMARY KEY (session_id, tab_ref)
    )
  `;
  yield* sql`ALTER TABLE browser_tabs ADD COLUMN waits_for TEXT`;
});
