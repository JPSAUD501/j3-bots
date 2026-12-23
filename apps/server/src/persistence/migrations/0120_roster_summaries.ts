// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// What the roster reads of each conversation and room (`Entries.summaries`).
//
// `asked_at` is when an entry last asked the operator something after it was
// written: the card of a routine's run, once the run came to its yes. It
// places the row there as a card posted at that moment would, and stays once
// the yes is answered, so the row never drops back. Runs already at or past
// a yes get the time their latest one opened.
//
// The `_shown` indexes leave out a bot's work, so the newest entry a row
// shows is found at once however much work came after it: a helper's
// conversation can hold nothing but work, and every event of a turn reads
// its row again. `Entries.summaries` names them (`INDEXED BY`), so a query
// whose filter stops matching theirs, as when a kind of work is added,
// fails rather than read every entry.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`ALTER TABLE entries ADD COLUMN asked_at TEXT`;
  yield* sql`
    UPDATE entries SET asked_at = asked.at
    FROM (
      SELECT r.entry_id AS id, MAX(s.started_at) AS at
      FROM routine_runs r JOIN routine_run_steps s ON s.run_id = r.id
      WHERE r.entry_id IS NOT NULL AND s.ask_json IS NOT NULL
      GROUP BY r.entry_id
    ) AS asked
    WHERE entries.id = asked.id
  `;
  yield* sql`
    CREATE INDEX entries_asked ON entries (conversation_bot_id, asked_at)
    WHERE asked_at IS NOT NULL
  `;

  yield* sql`
    CREATE INDEX entries_conversation_shown ON entries (conversation_bot_id, position)
    WHERE conversation_bot_id IS NOT NULL AND kind NOT IN ('work-fold', 'handoff')
  `;
  yield* sql`
    CREATE INDEX entries_room_shown ON entries (room_id, position)
    WHERE room_id IS NOT NULL AND kind NOT IN ('work-fold', 'handoff')
  `;
  yield* sql`
    CREATE INDEX entries_telegram_shown ON entries (telegram_bot_id, position)
    WHERE telegram_bot_id IS NOT NULL AND kind NOT IN ('work-fold', 'handoff')
  `;
});
