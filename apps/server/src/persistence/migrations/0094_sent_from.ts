// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Where the person sent a message from, which its bot reads beside it
// (decision 0152): the place in J3 Bots (`sent_via`, a `MessageVia`) and
// the paired device it came from (`sent_device_id`), which the server
// decides. Both are null for every entry but a message of the person's, and
// for every message sent before this. A device that leaves with an export
// leaves its messages with the place alone.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE entries ADD COLUMN sent_via TEXT`;
  yield* sql`
    ALTER TABLE entries ADD COLUMN sent_device_id TEXT
      REFERENCES devices (id) ON DELETE SET NULL
  `;
  yield* sql`
    CREATE INDEX entries_sent_device ON entries (sent_device_id)
    WHERE sent_device_id IS NOT NULL
  `;
});
