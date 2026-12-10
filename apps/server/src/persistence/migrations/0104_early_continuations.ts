// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Continuing a turn that met a usage limit at the reset the server reads
// from the provider's usage windows (`turns/EarlyContinuations.ts`):
//
// - `dispatches.early_continuation_refused`: whether the engine refused to
//   continue the dispatch's turn then, before the reset the engine armed:
//   the engine's own continuation stands, and the server does not ask again
//   for that turn. Cleared with each link of the chain the dispatch follows.
// - `turns.limit_resets_at`, `turns.limit_kind`: the reset the windows gave
//   for the turn's usage limit, and which limit it is, kept once read, since
//   the windows stop showing a limit once it has reset.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    ALTER TABLE dispatches ADD COLUMN early_continuation_refused INTEGER NOT NULL DEFAULT 0
      CHECK (early_continuation_refused IN (0, 1))
  `;
  yield* sql`ALTER TABLE turns ADD COLUMN limit_resets_at TEXT`;
  yield* sql`ALTER TABLE turns ADD COLUMN limit_kind TEXT`;
});
