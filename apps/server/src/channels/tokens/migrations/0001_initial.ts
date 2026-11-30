// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// The channels' tokens (decision 0133), in a file of their own beside
// nothing else: no update copies it, no export carries it, and the secrets'
// own database is left as it was, so a release without channels still reads
// every secret. Each token is sealed under the channels' subkey of the
// secrets, bound to its row's id (`docs/architecture/server.md`, "Channel
// tokens").
//
// - `meta`: the file's one row, the key check.
// - `tokens`: a token by its id, `<channel>:channel` for the channel's own
//   account (Telegram's hub) or `<channel>:bot:<bot>` for a bot's, with the
//   channel and the bot it is for, so a bot's tokens go when it does.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE meta (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      check_nonce TEXT NOT NULL,
      check_sealed TEXT NOT NULL
    )
  `;

  yield* sql`
    CREATE TABLE tokens (
      id TEXT PRIMARY KEY,
      channel TEXT NOT NULL,
      bot_id TEXT,
      nonce TEXT NOT NULL,
      sealed TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    )
  `;
  yield* sql`CREATE INDEX tokens_by_bot ON tokens (bot_id)`;
});
