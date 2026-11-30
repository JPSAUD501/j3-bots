// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// A little one's history can be read (decision 0140). `little_ones` keeps
// each little one a turn lists, and each one those hand work to
// (`parent_id`): as the turn's work last showed it (`one_json`), where the
// engine keeps its history (`source`, opaque, null when it keeps none J3 Bots
// can read), and the history saved as it ended (`history_json`), read in its
// place from then on. A little one a later turn takes up again moves to that
// turn. Each goes with its turn, with the room its turn spoke to, and with
// the little one that handed it work.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE little_ones (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      engine_turn_id TEXT NOT NULL,
      room_id TEXT REFERENCES rooms (id) ON DELETE CASCADE,
      parent_id TEXT REFERENCES little_ones (id) ON DELETE CASCADE,
      one_json TEXT NOT NULL,
      source TEXT,
      history_json TEXT,
      FOREIGN KEY (session_id, engine_turn_id)
        REFERENCES turns (session_id, engine_turn_id) ON DELETE CASCADE
    )
  `;
  yield* sql`CREATE INDEX little_ones_turn ON little_ones (session_id, engine_turn_id)`;
  yield* sql`CREATE INDEX little_ones_room ON little_ones (room_id)`;
  yield* sql`CREATE INDEX little_ones_parent ON little_ones (parent_id)`;
});
