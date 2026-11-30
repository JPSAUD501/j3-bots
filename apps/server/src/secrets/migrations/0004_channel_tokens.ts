// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// A channel's tokens (decision 0133): the person's Telegram bots' tokens,
// each a record of a kind of its own, `channel`, with one sealed field. Like
// a connector's, such a record is no secret of the person's list: no bot
// uses it, nothing shows it, and only the channel reads it. The check on
// `records.kind` refuses the new kind, so the column is replaced in place,
// as migration 0002 replaced it.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    ALTER TABLE records ADD COLUMN record_kind TEXT NOT NULL DEFAULT 'login' CHECK (
      record_kind IN ('login', 'value', 'connector', 'channel')
    )
  `;
  yield* sql`UPDATE records SET record_kind = kind`;
  yield* sql`ALTER TABLE records DROP COLUMN kind`;
  yield* sql`ALTER TABLE records RENAME COLUMN record_kind TO kind`;
});
