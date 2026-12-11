// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Rooms the operator forms and joins with a gesture (`rooms/Introductions.ts`):
//
// - `room_introductions`: each bot the gesture put in a room, which is woken
//   to introduce itself once `due_at` has passed, so an Undo before then costs
//   nothing. `formed` is 1 for a member of a room the gesture formed, 0 for a
//   bot that joined one. `wake_id` is the wake it was woken with, and
//   `woken_at` when.
// - `rooms.naming`: the room's name is a stand-in its members are to replace
//   with one they agree on (`name_room`).
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE room_introductions (
      room_id TEXT NOT NULL REFERENCES rooms (id) ON DELETE CASCADE,
      bot_id TEXT NOT NULL REFERENCES bots (id) ON DELETE CASCADE,
      formed INTEGER NOT NULL CHECK (formed IN (0, 1)),
      due_at TEXT NOT NULL,
      wake_id TEXT REFERENCES wakes (id) ON DELETE SET NULL,
      woken_at TEXT,
      PRIMARY KEY (room_id, bot_id)
    )
  `;
  yield* sql`
    CREATE INDEX room_introductions_due ON room_introductions (due_at) WHERE woken_at IS NULL
  `;
  yield* sql`
    ALTER TABLE rooms ADD COLUMN naming INTEGER NOT NULL DEFAULT 0 CHECK (naming IN (0, 1))
  `;
});
