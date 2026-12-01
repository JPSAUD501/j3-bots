// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// The person's look is one, on every device (decision 0149): the theme they
// picked is `default_theme`, which until now only started new devices, and
// light, dark or the system's is kept beside it, the system's until they
// pick another. No device's own choice is carried over.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    ALTER TABLE settings ADD COLUMN appearance TEXT NOT NULL DEFAULT 'system'
      CHECK (appearance IN ('system', 'light', 'dark'))
  `;
});
