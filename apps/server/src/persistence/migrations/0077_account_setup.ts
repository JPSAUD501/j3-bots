// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// What a power user sets of each AI account beyond its program (decision
// 0122): the models they added by id, and the names of the environment
// variables its harness runs with, whose values are in the engine's secret
// store alone. And two choices for every account: how often the server
// checks them, every five minutes at first, and when an idle Claude Code
// session compacts, before the cache expires as it always did.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE provider_accounts ADD COLUMN custom_models_json TEXT NOT NULL DEFAULT '[]'`;
  yield* sql`
    CREATE TABLE provider_account_variables (
      provider_id TEXT NOT NULL REFERENCES provider_accounts (id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      position INTEGER NOT NULL,
      PRIMARY KEY (provider_id, name)
    )
  `;
  yield* sql`ALTER TABLE settings ADD COLUMN provider_check_minutes INTEGER NOT NULL DEFAULT 5`;
  yield* sql`
    ALTER TABLE settings ADD COLUMN idle_compaction TEXT NOT NULL DEFAULT 'before-cache-expires'
      CHECK (idle_compaction IN ('before-cache-expires', 'on-return', 'off'))
  `;
});
