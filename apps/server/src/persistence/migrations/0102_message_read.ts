// SPDX-License-Identifier: AGPL-3.0-or-later
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// When the bot took in what a dispatch carried (decision 0182): the turn it
// owns showed its first work, or ended completed, or, for a steer, the turn
// it rode showed work after taking it (`steer_taken`). The operator's message
// shows `read` once every recipient's dispatch has it.
//
// What earlier releases kept says it for the dispatches whose turn started:
// one whose turn shows work after its start (`last_activity_at`, which a
// turn starts with) or completed was read then, and a steer only once its
// turn had taken it. A turn that started and failed before doing anything
// was not: its message shows delivered alone. The operator's messages that
// now read as read are recorded as changes of where they are, so clients
// read them again.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const now = DateTime.formatIso(yield* DateTime.now);

  yield* sql`ALTER TABLE dispatches ADD COLUMN read_at TEXT`;
  yield* sql`
    UPDATE dispatches SET read_at = (
      SELECT t.last_activity_at FROM turns t
      WHERE t.session_id = dispatches.session_id AND t.engine_turn_id = dispatches.engine_turn_id
    )
    WHERE status IN ('delivered', 'finished')
      AND (delivery = 'start' OR engine_turn_id IS NOT steer_turn_id OR steer_taken = 1)
      AND EXISTS (
        SELECT 1 FROM turns t
        WHERE t.session_id = dispatches.session_id
          AND t.engine_turn_id = dispatches.engine_turn_id
          AND (
            t.last_activity_at > t.started_at
            OR json_extract(t.outcome_json, '$._tag') = 'completed'
          )
      )
  `;

  // Every recipient it still counts has a dispatch the bot read: the same
  // wakes the server reads a message's delivery from.
  const read = sql`
    SELECT e.id FROM entries e
    WHERE e.kind = 'message' AND e.author_kind = 'operator'
      AND json_extract(e.body_json, '$.delivery._tag') = 'delivered'
      AND EXISTS (SELECT 1 FROM wakes w WHERE w.source_entry_id = e.id)
      AND NOT EXISTS (
        SELECT 1 FROM wakes w LEFT JOIN dispatches d ON d.id = w.dispatch_id
        WHERE w.source_entry_id = e.id AND w.recipient_left = 0
          AND NOT EXISTS (SELECT 1 FROM wakes r WHERE r.retry_of = w.id)
          AND (d.id IS NULL OR d.read_at IS NULL)
      )
  `;
  for (const [scope, column] of [
    ["conversation:", "conversation_bot_id"],
    ["room:", "room_id"],
    ["telegram:", "telegram_bot_id"],
  ] as const) {
    yield* sql`
      INSERT INTO changes (scope, entity_id, removed, created_at)
      SELECT ${scope} || ${sql.literal(column)}, id, 0, ${now}
      FROM entries WHERE id IN (${read}) AND ${sql.literal(column)} IS NOT NULL
    `;
  }
  yield* sql`
    UPDATE entries
    SET body_json = json_set(body_json, '$.delivery', json_object('_tag', 'delivered', 'read', json('true'))),
      updated_at = ${now}
    WHERE id IN (${read})
  `;
});
