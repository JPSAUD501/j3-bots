// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// The Pinned strip is one list, in an order (decision 0132): bots, rooms and
// apps together, which the operator and their bots arrange. It replaces the
// `pinned` flag each bot and room kept, which had no order between them. A
// key is `pinKeyText`'s: `bot:<id>`, `room:<id>` or `app:<id>`.
//
// What was pinned stays pinned, in the order the roster showed it: bots
// before rooms, each oldest first. Deleting a bot, a room or an app takes it
// out of the strip in the same statement.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE pins (
      key TEXT PRIMARY KEY,
      position INTEGER NOT NULL CHECK (position >= 0)
    )
  `;
  yield* sql`
    INSERT INTO pins (key, position)
    SELECT key, ROW_NUMBER() OVER (ORDER BY kind, created_at, id) - 1
    FROM (
      SELECT 'bot:' || id AS key, 0 AS kind, created_at, id FROM bots WHERE pinned = 1
      UNION ALL
      SELECT 'room:' || id AS key, 1 AS kind, created_at, id FROM rooms WHERE pinned = 1
    )
  `;
  yield* sql`ALTER TABLE bots DROP COLUMN pinned`;
  yield* sql`ALTER TABLE rooms DROP COLUMN pinned`;
  yield* sql`
    CREATE TRIGGER bots_unpinned AFTER DELETE ON bots
    BEGIN
      DELETE FROM pins WHERE key = 'bot:' || OLD.id;
    END
  `;
  yield* sql`
    CREATE TRIGGER rooms_unpinned AFTER DELETE ON rooms
    BEGIN
      DELETE FROM pins WHERE key = 'room:' || OLD.id;
    END
  `;
  yield* sql`
    CREATE TRIGGER bot_apps_unpinned AFTER DELETE ON bot_apps
    BEGIN
      DELETE FROM pins WHERE key = 'app:' || OLD.id;
    END
  `;
});
