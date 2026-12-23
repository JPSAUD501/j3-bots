// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// A bot's time on a person's screen is one entry, as a call is (decision
// 0192), where migration 0108 had one per request. What was asked in it, and
// what the bot did and said, is a row per request here, which only the bot
// reads. `ended` is null while the bot is at it. Each entry there was becomes
// a time of its own, with its one request. The notes about them that waited
// for a bot's next message go: it can read the requests themselves.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE screen_requests (
      seq INTEGER PRIMARY KEY,
      entry_id TEXT NOT NULL REFERENCES entries (id) ON DELETE CASCADE,
      asked TEXT NOT NULL,
      steps_json TEXT NOT NULL,
      ended TEXT CHECK (ended IN ('done', 'stopped', 'failed')),
      started_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;
  yield* sql`CREATE INDEX screen_requests_entry ON screen_requests (entry_id)`;
  yield* sql`CREATE INDEX screen_requests_open ON screen_requests (entry_id) WHERE ended IS NULL`;
  yield* sql`
    INSERT INTO screen_requests (entry_id, asked, steps_json, ended, started_at, updated_at)
    SELECT id, json_extract(body_json, '$.asked'), json_extract(body_json, '$.steps'),
      CASE json_extract(body_json, '$.status._tag')
        WHEN 'working' THEN 'stopped'
        ELSE json_extract(body_json, '$.status._tag')
      END,
      created_at, COALESCE(json_extract(body_json, '$.status.at'), updated_at)
    FROM entries WHERE kind = 'screen-run' ORDER BY seq
  `;
  yield* sql`DROP INDEX entries_screen_run`;
  yield* sql`
    UPDATE entries SET body_json = json_object(
      'startedAt', created_at,
      'status', json_object(
        '_tag', 'ended',
        'at', COALESCE(json_extract(body_json, '$.status.at'), updated_at)
      )
    )
    WHERE kind = 'screen-run'
  `;
  yield* sql`
    CREATE INDEX entries_screen_run ON entries (id)
    WHERE kind = 'screen-run' AND json_extract(body_json, '$.status._tag') = 'live'
  `;
  yield* sql`DELETE FROM catch_up_notes WHERE json_extract(note_json, '$._tag') = 'screen-run'`;
});
