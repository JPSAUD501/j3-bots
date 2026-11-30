// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// A bot's ask to add an extension from the Chrome Web Store to the person's
// browsers, or to remove one, is a card of a new kind, `browser-extension`
// (decision 0129): nothing changes until the person says yes on it.
// `browser_extension_asks` keeps each ask still open, with the bot that
// asked, the extension it names and what it asks. `browser_extension_decisions`
// keeps each yes, written with the card it closes, until it is handed on
// to the desktops (`delivered`), and after that the latest for each
// extension, to tell of an add a desktop drops.
//
// The check on `entries.kind` refuses the new kind, so the entries are
// rebuilt as migration 0084 rebuilt them: a new table in the shape
// `sqlite_schema` keeps, with only that check changed, the rows copied, the
// old one dropped and the new one renamed in its place, its indexes and
// triggers made again. The check must read as migration 0082 wrote it, or
// this fails rather than lose it. The migrator runs with foreign keys off
// and checks them before it commits, so every reference names the new table
// once it takes the name.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const KINDS = {
    from: "'bot-app', 'bot-app-delete'",
    to: "'bot-app', 'bot-app-delete', 'browser-extension'",
  };
  const rows = yield* sql<{ readonly type: string; readonly sql: string | null }>`
    SELECT type, sql FROM sqlite_schema WHERE tbl_name = 'entries' ORDER BY type DESC
  `;
  const created = rows.find((row) => row.type === "table")?.sql;
  if (created === undefined || created === null) {
    return yield* Effect.die("The entries are not there to rebuild");
  }
  // Renamed into place by migration 0084, the table's text names it in quotes.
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
  yield* sql.unsafe(shape);
  yield* sql.unsafe(`INSERT INTO entries_rebuilt (${columns}) SELECT ${columns} FROM entries`);
  yield* sql`DROP TABLE entries`;
  yield* sql`ALTER TABLE entries_rebuilt RENAME TO entries`;
  for (const statement of after) yield* sql.unsafe(statement);

  yield* sql`
    CREATE TABLE browser_extension_asks (
      entry_id TEXT PRIMARY KEY REFERENCES entries (id) ON DELETE CASCADE,
      bot_id TEXT NOT NULL,
      extension_id TEXT NOT NULL,
      ask TEXT NOT NULL CHECK (ask IN ('add', 'remove'))
    )
  `;
  yield* sql`CREATE INDEX browser_extension_asks_bot ON browser_extension_asks (bot_id)`;
  yield* sql`
    CREATE TABLE browser_extension_decisions (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      entry_id TEXT NOT NULL UNIQUE,
      extension_id TEXT NOT NULL,
      ask TEXT NOT NULL CHECK (ask IN ('add', 'remove')),
      decision TEXT NOT NULL,
      delivered INTEGER NOT NULL DEFAULT 0 CHECK (delivered IN (0, 1))
    )
  `;
  yield* sql`
    CREATE INDEX browser_extension_decisions_extension
    ON browser_extension_decisions (extension_id, seq)
  `;
});
