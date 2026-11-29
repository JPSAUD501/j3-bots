// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// A routine can watch a part of a page (decision 0127): the server reads it
// on an interval and runs the routine only when it changes or meets the
// bot's condition.
//
// A watch routine's changes are entries of a new kind, `watch-routine-change`,
// and a run of one with several steps is shown by a `watch-routine-run`,
// which the check on `entries.kind` refuses: the column is replaced in place,
// as migration 0063 replaced it, with every kind 0063 allows and the new
// ones, and the index 0068 made on it is made again.
//
// `routine_page_watches` holds where each page watch stands: the trigger it
// was set for (`trigger_key`), so a new one starts afresh; watching, waiting
// (and why) or stopped (and why), and since when; when it last read its part
// and what the part said, as shown (`seen`) and as compared (`part`), and
// whether the condition held then (`holds`), all null until its first read;
// how many reads in a row missed the part or failed; when it reads next; a
// change seen once that a second read is to confirm (`confirm_json`); and a
// change confirmed that waits for the routine's previous run to end
// (`pending_json`).
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TEMP TABLE kept_room_rounds AS
    SELECT id, room_round FROM entries WHERE room_round IS NOT NULL
  `;
  yield* sql`DROP TRIGGER entries_fixed_place`;
  yield* sql`DROP TRIGGER entries_fixed_round`;
  yield* sql`DROP TRIGGER pair_messages_gone`;
  yield* sql`DROP INDEX entries_room_word`;
  yield* sql`DROP INDEX entries_connector_input`;
  yield* sql`ALTER TABLE entries DROP COLUMN room_round`;
  yield* sql`
    ALTER TABLE entries ADD COLUMN entry_kind TEXT NOT NULL DEFAULT 'message' CHECK (
      entry_kind IN (
        'message', 'question', 'approval', 'secret-request', 'browser-help', 'secret-ask',
        'work-fold', 'notice', 'handoff', 'routine-change', 'connector-suggestion',
        'connector-auth', 'connector-input', 'connector-ask', 'routine-run',
        'event-routine-change', 'event-routine-run', 'connector-app',
        'watch-routine-change', 'watch-routine-run'
      )
    )
  `;
  yield* sql`UPDATE entries SET entry_kind = kind`;
  yield* sql`ALTER TABLE entries DROP COLUMN kind`;
  yield* sql`ALTER TABLE entries RENAME COLUMN entry_kind TO kind`;
  yield* sql`
    ALTER TABLE entries ADD COLUMN room_round INTEGER
      CHECK (room_round IS NULL OR (room_round >= 0 AND room_id IS NOT NULL AND kind = 'message'))
  `;
  yield* sql`
    UPDATE entries
    SET room_round = (SELECT k.room_round FROM kept_room_rounds k WHERE k.id = entries.id)
    WHERE id IN (SELECT id FROM kept_room_rounds)
  `;
  yield* sql`DROP TABLE kept_room_rounds`;
  yield* sql`
    CREATE TRIGGER entries_fixed_round
    BEFORE UPDATE OF room_round ON entries
    WHEN OLD.room_round IS NOT NULL AND NEW.room_round IS NOT OLD.room_round
    BEGIN
      SELECT RAISE(ABORT, 'a room message keeps its round');
    END
  `;
  yield* sql`CREATE INDEX entries_room_word ON entries (room_id, position) WHERE room_round = 0`;
  yield* sql`
    CREATE INDEX entries_connector_input ON entries (conversation_bot_id)
    WHERE kind = 'connector-input'
  `;
  yield* sql`
    CREATE TRIGGER pair_messages_gone
    BEFORE DELETE ON entries
    WHEN OLD.kind = 'handoff'
    BEGIN
      DELETE FROM pair_messages
      WHERE (sent_entry_id = OLD.id AND received_entry_id IS NULL)
        OR (received_entry_id = OLD.id AND sent_entry_id IS NULL);
    END
  `;
  yield* sql`
    CREATE TRIGGER entries_fixed_place
    BEFORE UPDATE OF conversation_bot_id, room_id, position, kind ON entries
    BEGIN
      SELECT RAISE(ABORT, 'an entry keeps its target, its place and its kind');
    END
  `;

  yield* sql`
    CREATE TABLE routine_page_watches (
      routine_id TEXT PRIMARY KEY REFERENCES routines (id) ON DELETE CASCADE,
      trigger_key TEXT NOT NULL,
      state TEXT NOT NULL CHECK (state IN ('watching', 'waiting', 'stopped')),
      wait_reason TEXT CHECK (wait_reason IN ('unreachable', 'slowed')),
      stop_reason TEXT
        CHECK (stop_reason IN ('sign-in', 'blocked', 'gone', 'target-gone', 'no-browser')),
      state_since TEXT NOT NULL,
      checked_at TEXT,
      seen TEXT,
      part TEXT,
      holds INTEGER CHECK (holds IN (0, 1)),
      misses INTEGER NOT NULL DEFAULT 0,
      failures INTEGER NOT NULL DEFAULT 0,
      next_at TEXT NOT NULL,
      confirm_json TEXT,
      pending_json TEXT,
      updated_at TEXT NOT NULL,
      CHECK ((state = 'waiting') = (wait_reason IS NOT NULL)),
      CHECK ((state = 'stopped') = (stop_reason IS NOT NULL))
    )
  `;
  yield* sql`CREATE INDEX routine_page_watches_due ON routine_page_watches (next_at)`;
});
