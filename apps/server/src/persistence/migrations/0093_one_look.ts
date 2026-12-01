// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// The person's look is one, on every device (decision 0149): the theme and
// light, dark or the system's they pick, kept beside `default_theme`, which
// still starts a device that has picked no theme of its own. Both are null
// until the person picks one: until then each device keeps the choice it had,
// so updating changes no device's look.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE settings ADD COLUMN theme TEXT`;
  yield* sql`
    ALTER TABLE settings ADD COLUMN appearance TEXT
      CHECK (appearance IN ('system', 'light', 'dark'))
  `;
});
