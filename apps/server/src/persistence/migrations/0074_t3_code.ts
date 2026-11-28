// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// The person's own T3 Code as a connector (decision 0116). `loopback` says
// the person confirmed an address on the server's own machine, which only
// Settings → T3 Code adds; `t3_code_environment` is the environment of the
// T3 Code a connector reaches, set only for one added there, so the page
// finds it and a second Connect adds no other. A removal keeps what such a
// connector's sign-in reached of its own address, so its revocation at T3
// Code goes there once the connector's row is gone.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    ALTER TABLE connectors
    ADD COLUMN loopback INTEGER NOT NULL DEFAULT 0 CHECK (loopback IN (0, 1))
  `;
  yield* sql`ALTER TABLE connectors ADD COLUMN t3_code_environment TEXT`;
  yield* sql`
    ALTER TABLE connector_removals
    ADD COLUMN loopback INTEGER NOT NULL DEFAULT 0 CHECK (loopback IN (0, 1))
  `;
  yield* sql`
    ALTER TABLE connector_removals
    ADD COLUMN private_network INTEGER NOT NULL DEFAULT 0 CHECK (private_network IN (0, 1))
  `;
  yield* sql`
    CREATE UNIQUE INDEX connectors_by_t3_code_environment
    ON connectors (t3_code_environment) WHERE t3_code_environment IS NOT NULL
  `;
});
