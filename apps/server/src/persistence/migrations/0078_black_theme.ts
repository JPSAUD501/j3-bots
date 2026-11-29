// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// The built-in Black theme takes the id `preto`. A theme saved before under
// that id would be hidden behind it and could no longer be deleted, so it
// moves to the first of `preto-2`, `preto-3`… that no theme has or had, with
// its image, and a default that named it follows it.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const saved = yield* sql`SELECT id FROM themes WHERE id = 'preto'`;
  if (saved.length === 0) return;
  const free = (id: string) =>
    Effect.map(
      sql`
        SELECT id FROM themes WHERE id = ${id}
        UNION SELECT id FROM retired_theme_ids WHERE id = ${id}
      `,
      (rows) => rows.length === 0,
    );
  let n = 2;
  while (!(yield* free(`preto-${n}`))) n++;
  const id = `preto-${n}`;
  yield* sql`UPDATE themes SET id = ${id} WHERE id = 'preto'`;
  yield* sql`UPDATE theme_backgrounds SET theme_id = ${id} WHERE theme_id = 'preto'`;
  yield* sql`UPDATE settings SET default_theme = ${id} WHERE default_theme = 'preto'`;
});
