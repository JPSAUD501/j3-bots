// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// What a bot did on a person's own screen (decision 0192) is an entry of a
// new kind, `screen-run`, one per request, and the AI account it runs on
// there is a setting (`Settings.screenProvider`), null for the server to
// choose. The account names no row by a reference: removing it clears the
// setting (`providers/Accounts.ts`).
//
// The check on `entries.kind` refuses the new kind, so the entries are
// rebuilt as migration 0086 rebuilt them: a new table in the shape
// `sqlite_schema` keeps, with only that check changed, the rows copied, the
// old one dropped and the new one renamed in its place, its indexes and
// triggers made again. The check must read as migration 0086 wrote it, or
// this fails rather than lose it. The migrator runs with foreign keys off
// and checks them before it commits, so every reference names the new table
// once it takes the name. The rows keep their `seq`, which the index of
// messages' words goes by (migration 0096), and the count of it goes on past
// rows deleted.
//
// `entries_screen_run` holds the few still open: the bots at a request on a
// screen now, and what a server that went away left behind.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const KINDS = {
    from: "'bot-app-delete', 'browser-extension'",
    to: "'bot-app-delete', 'browser-extension', 'screen-run'",
  };
  const rows = yield* sql<{ readonly type: string; readonly sql: string | null }>`
    SELECT type, sql FROM sqlite_schema WHERE tbl_name = 'entries' ORDER BY type DESC
  `;
  const created = rows.find((row) => row.type === "table")?.sql;
  if (created === undefined || created === null) {
    return yield* Effect.die("The entries are not there to rebuild");
  }
  const renamed = created.replace(/^CREATE TABLE "?entries"? \(/, "CREATE TABLE entries_rebuilt (");
  if (renamed === created) return yield* Effect.die("The entries read as made elsewhere");
  if (!renamed.includes(KINDS.from)) {
    return yield* Effect.die(`The entries have no check naming \`${KINDS.from}\``);
  }
  const shape = renamed.split(KINDS.from).join(KINDS.to);
  // An index SQLite makes for a key has no text, and comes back with the key.
  const after = rows.flatMap((row) => (row.type !== "table" && row.sql !== null ? [row.sql] : []));
  const [{ columns } = { columns: "" }] = yield* sql<{ readonly columns: string }>`
    SELECT group_concat(name, ', ') AS columns FROM pragma_table_info('entries')
  `;
  if (columns === "") return yield* Effect.die("The entries have no columns");
  const counted = yield* sql<{ readonly seq: number }>`
    SELECT seq FROM sqlite_sequence WHERE name = 'entries'
  `;
  yield* sql.unsafe(shape);
  yield* sql.unsafe(`INSERT INTO entries_rebuilt (${columns}) SELECT ${columns} FROM entries`);
  yield* sql`DROP TABLE entries`;
  yield* sql`ALTER TABLE entries_rebuilt RENAME TO entries`;
  for (const { seq } of counted) {
    yield* sql`UPDATE sqlite_sequence SET seq = MAX(seq, ${seq}) WHERE name = 'entries'`;
  }
  for (const statement of after) yield* sql.unsafe(statement);
  yield* sql`
    CREATE INDEX entries_screen_run ON entries (conversation_bot_id)
    WHERE kind = 'screen-run' AND json_extract(body_json, '$.status._tag') = 'working'
  `;

  yield* sql`ALTER TABLE settings ADD COLUMN screen_provider_id TEXT`;
});
