// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// An Android phone's notifications come over its own link to the server
// (decision 0128), not through a push service: the push registrations, the
// deliveries waiting on the service and the service's own row go, and a phone
// pairs its link again when its app updates.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`DROP TABLE push_deliveries`;
  yield* sql`DROP TABLE push_registrations`;
  yield* sql`DROP TABLE push_service`;

  // A phone whose link is on: one row per device at most, written when the
  // link first says hello and gone when the person turns it off or the device
  // is revoked. `language` is the one the app shows, which notifications are
  // worded in. `heard_at` is when its link last said anything: while no link
  // is open, how long the phone has been out of reach.
  yield* sql`
    CREATE TABLE phone_links (
      device_id TEXT NOT NULL PRIMARY KEY REFERENCES devices (id) ON DELETE CASCADE,
      language TEXT NOT NULL,
      linked_at TEXT NOT NULL,
      heard_at TEXT NOT NULL
    )
  `;

  // One notification for one phone, written with the entry it is about and
  // worded then: `body` as the previews setting allowed, `plain_body` the
  // same words without the preview, for a send after previews were turned
  // off. It is sent each time the phone's link opens until the phone says it
  // is shown, which deletes it, or `deadline_at` passes.
  yield* sql`
    CREATE TABLE phone_deliveries (
      id TEXT PRIMARY KEY,
      entry_id TEXT NOT NULL REFERENCES entries (id) ON DELETE CASCADE,
      device_id TEXT NOT NULL REFERENCES phone_links (device_id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      plain_body TEXT NOT NULL,
      deadline_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE (entry_id, device_id)
    )
  `;
  yield* sql`CREATE INDEX phone_deliveries_deadline ON phone_deliveries (deadline_at)`;
});
