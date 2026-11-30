// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// The computers whose desktop app lets bots use them, the bots it lets, and
// what each call did there (decision 0143).
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  // A computer whose app keeps its link on: from its first `hello` until it
  // says `bye`, as the person turns bots off there, or the device is revoked.
  // A link that drops, as the computer sleeps or the app quits, keeps it.
  // `setup_json` is what it last said of itself (`ComputerSetup`).
  yield* sql`
    CREATE TABLE computer_links (
      device_id TEXT PRIMARY KEY REFERENCES devices (id) ON DELETE CASCADE,
      setup_json TEXT NOT NULL,
      linked_at TEXT NOT NULL,
      heard_at TEXT NOT NULL
    )
  `;

  // Each bot that may use a computer. A deleted bot leaves.
  yield* sql`
    CREATE TABLE computer_bots (
      device_id TEXT NOT NULL REFERENCES computer_links (device_id) ON DELETE CASCADE,
      bot_id TEXT NOT NULL REFERENCES bots (id) ON DELETE CASCADE,
      PRIMARY KEY (device_id, bot_id)
    )
  `;
  yield* sql`CREATE INDEX computer_bots_bot ON computer_bots (bot_id)`;

  // What a bot's call to a computer did there, as the computer answered it,
  // by the engine session and the call, which is its work step's id, as
  // `phone_steps` is. While a command runs, `progress` is the last line it
  // wrote. It goes with the session.
  yield* sql`
    CREATE TABLE computer_steps (
      session_id TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
      call_id TEXT NOT NULL,
      computer_json TEXT NOT NULL,
      progress TEXT,
      PRIMARY KEY (session_id, call_id)
    )
  `;
});
