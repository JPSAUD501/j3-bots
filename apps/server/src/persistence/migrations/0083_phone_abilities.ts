// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// What a phone lets bots use over its link, and what each call did there (decision 0131).
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  // An ability the person turned on on their phone: written from the app on
  // that phone, and gone when they turn it off there, turn the link off or
  // the device is revoked, as its `phone_links` row goes.
  yield* sql`
    CREATE TABLE phone_abilities (
      device_id TEXT NOT NULL REFERENCES phone_links (device_id) ON DELETE CASCADE,
      ability TEXT NOT NULL,
      PRIMARY KEY (device_id, ability)
    )
  `;

  // Each bot that may use an ability of a phone. A deleted bot leaves; the
  // ability stays on, for the bots the person chooses next.
  yield* sql`
    CREATE TABLE phone_ability_bots (
      device_id TEXT NOT NULL,
      ability TEXT NOT NULL,
      bot_id TEXT NOT NULL REFERENCES bots (id) ON DELETE CASCADE,
      PRIMARY KEY (device_id, ability, bot_id),
      FOREIGN KEY (device_id, ability) REFERENCES phone_abilities (device_id, ability)
        ON DELETE CASCADE
    )
  `;
  yield* sql`CREATE INDEX phone_ability_bots_bot ON phone_ability_bots (bot_id)`;

  // What a bot's call to the phone did, as the phone answered it, by the
  // engine session and the call, which is its work step's id: the engine
  // writes the step again as it ends, and this is applied to it each time,
  // as `connector_steps` is. It goes with the session.
  yield* sql`
    CREATE TABLE phone_steps (
      session_id TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
      call_id TEXT NOT NULL,
      phone_json TEXT NOT NULL,
      PRIMARY KEY (session_id, call_id)
    )
  `;
});
