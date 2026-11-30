// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Bot apps (decision 0131). A bot publishes an app from a folder of its
// workspace; each publication is a version the server keeps, its document
// stored once by digest, as a connector app's is. The app's records live
// here, typed by the version's manifest, and every change to them is
// recorded in `changes` under the app's own scope (`app:<id>`).
//
// An app is the operator's, as a bot is. `made_by` is the bot that made it,
// whose folder `slug` its versions come from, and names no row of `bots`:
// when that bot is deleted, its apps stay exactly as they were. Whether an
// app is pinned is the Pinned strip's (`pins`, migration 0083).
// `data_bytes` keeps the weight of the app's records, which every write
// checks against the app's limit.
//
// A publication that changes the collections migrates the records; the
// records as they were before are kept in `bot_app_snapshots` under the
// version that migrated them, so restoring an earlier version brings back
// its data too.
//
// A publication is an entry of its bot's reply, of a new kind, `bot-app`, and
// a bot's ask to delete an app is a card of another, `bot-app-delete`. The
// check on `entries.kind` refuses both, so the column is replaced in place,
// as migration 0079 replaced it, with every kind 0079 allows and the new ones.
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
        'watch-routine-change', 'watch-routine-run', 'bot-app', 'bot-app-delete'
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
    CREATE TABLE bot_apps (
      id TEXT PRIMARY KEY,
      made_by TEXT NOT NULL,
      slug TEXT NOT NULL,
      version INTEGER NOT NULL CHECK (version >= 1),
      archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
      data_bytes INTEGER NOT NULL DEFAULT 0 CHECK (data_bytes >= 0),
      created_at TEXT NOT NULL,
      published_at TEXT NOT NULL,
      UNIQUE (made_by, slug)
    )
  `;
  yield* sql`
    CREATE TABLE bot_app_documents (
      digest TEXT PRIMARY KEY,
      html TEXT NOT NULL
    )
  `;
  yield* sql`
    CREATE TABLE bot_app_versions (
      app_id TEXT NOT NULL REFERENCES bot_apps (id) ON DELETE CASCADE,
      version INTEGER NOT NULL CHECK (version >= 1),
      manifest_json TEXT NOT NULL,
      schema_digest TEXT NOT NULL,
      document_digest TEXT NOT NULL REFERENCES bot_app_documents (digest),
      note TEXT,
      migrated INTEGER NOT NULL CHECK (migrated IN (0, 1)),
      published_by TEXT,
      published_at TEXT NOT NULL,
      PRIMARY KEY (app_id, version)
    )
  `;
  yield* sql`
    CREATE TABLE bot_app_records (
      app_id TEXT NOT NULL REFERENCES bot_apps (id) ON DELETE CASCADE,
      id TEXT NOT NULL,
      collection TEXT NOT NULL,
      fields_json TEXT NOT NULL,
      bytes INTEGER NOT NULL CHECK (bytes >= 0),
      rev INTEGER NOT NULL CHECK (rev >= 1),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      created_by_bot TEXT,
      updated_by_bot TEXT,
      PRIMARY KEY (app_id, id)
    )
  `;
  yield* sql`CREATE INDEX bot_app_records_collection ON bot_app_records (app_id, collection)`;
  yield* sql`
    CREATE TABLE bot_app_snapshots (
      app_id TEXT NOT NULL REFERENCES bot_apps (id) ON DELETE CASCADE,
      version INTEGER NOT NULL CHECK (version >= 2),
      records_json TEXT NOT NULL,
      taken_at TEXT NOT NULL,
      PRIMARY KEY (app_id, version)
    )
  `;
  // A bot's ask to delete an app, while its card is open: closing it, by the
  // operator's answer or the app's deletion, takes the row away.
  yield* sql`
    CREATE TABLE bot_app_delete_asks (
      entry_id TEXT PRIMARY KEY REFERENCES entries (id) ON DELETE CASCADE,
      app_id TEXT NOT NULL,
      bot_id TEXT NOT NULL
    )
  `;
  yield* sql`CREATE INDEX bot_app_delete_asks_app ON bot_app_delete_asks (app_id)`;
});
