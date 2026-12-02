// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// The themes library's revision, which grows with each change to the saved
// themes and the person's look, in the change's own transaction. It orders
// the libraries a device receives and the answers to its picks, so a device
// settles on the server's latest look even when two picks cross.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE settings ADD COLUMN themes_revision INTEGER NOT NULL DEFAULT 0`;
});
