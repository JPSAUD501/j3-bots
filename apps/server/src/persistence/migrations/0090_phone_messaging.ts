// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// A phone's notifications show a conversation's messages together, as a
// messaging app's do, and what was read anywhere leaves the phone (decision
// 0147). Previews come on for everyone who never chose them.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  // A message's words for the phone, at most `PHONE_MESSAGE_LENGTH`
  // characters, when previews were on as its delivery was written; null for
  // any other entry, and with previews off, when the words never leave.
  yield* sql`ALTER TABLE phone_deliveries ADD COLUMN message_text TEXT`;

  // That a conversation or room was read up to `through`, for one phone that
  // may still show some of it: sent each time its link opens until the phone
  // says it took it, which deletes it, or `deadline_at` passes. One per phone
  // and target: a later read takes its place under a new id.
  yield* sql`
    CREATE TABLE phone_dismissals (
      id TEXT PRIMARY KEY,
      device_id TEXT NOT NULL REFERENCES phone_links (device_id) ON DELETE CASCADE,
      conversation_bot_id TEXT REFERENCES bots (id) ON DELETE CASCADE,
      room_id TEXT REFERENCES rooms (id) ON DELETE CASCADE,
      target_key TEXT NOT NULL,
      through INTEGER NOT NULL CHECK (through >= 0),
      deadline_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      CHECK ((conversation_bot_id IS NULL) <> (room_id IS NULL)),
      UNIQUE (device_id, target_key)
    )
  `;
  yield* sql`CREATE INDEX phone_dismissals_deadline ON phone_dismissals (deadline_at)`;

  // Previews were off until the operator turned them on. Each change of the
  // settings keeps a receipt with the settings it saved, so one that saved
  // previews on means the operator chose them, and whatever they are now is
  // their choice. Without one, nobody ever chose: they come on.
  yield* sql`
    UPDATE settings SET notification_previews = 1
    WHERE notification_previews = 0 AND NOT EXISTS (
      SELECT 1 FROM command_receipts
      WHERE method = 'settings.update'
        AND json_extract(result_json, '$.notifications.previews') = 1
    )
  `;
});
