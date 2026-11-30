// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// The Pinned strip is one list, in an order (decision 0132): bots, rooms and
// apps together, which the operator and their bots arrange. It replaces the
// `pinned` flag each bot and room kept, which had no order between them. A
// key is `pinKeyText`'s: `bot:<id>`, `room:<id>` or `app:<id>`.
//
// What was pinned stays pinned, in the order the roster showed it: bots
// before rooms, each oldest first. A hidden bot or room leaves it, as hiding
// one now does. Deleting a bot, a room or an app takes it
// out of the strip in the same statement.
//
// `pin_strip` holds the strip's version (`PinsVersion`), which every change
// to `pins` raises, whatever made it: an arrangement is refused when it was
// made from an earlier one.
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
      SELECT 'bot:' || id AS key, 0 AS kind, created_at, id FROM bots WHERE pinned = 1 AND hidden = 0
      UNION ALL
      SELECT 'room:' || id AS key, 1 AS kind, created_at, id FROM rooms WHERE pinned = 1 AND hidden = 0
    )
  `;
  yield* sql`
    CREATE TABLE pin_strip (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      version INTEGER NOT NULL CHECK (version >= 0)
    )
  `;
  yield* sql`INSERT INTO pin_strip (id, version) VALUES (1, 0)`;
  yield* sql`
    CREATE TRIGGER pins_added AFTER INSERT ON pins
    BEGIN
      UPDATE pin_strip SET version = version + 1;
    END
  `;
  yield* sql`
    CREATE TRIGGER pins_removed AFTER DELETE ON pins
    BEGIN
      UPDATE pin_strip SET version = version + 1;
    END
  `;
  yield* sql`
    CREATE TRIGGER pins_moved AFTER UPDATE ON pins
    BEGIN
      UPDATE pin_strip SET version = version + 1;
    END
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
