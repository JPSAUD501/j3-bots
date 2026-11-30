// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Telegram, a channel to the person's bots (decision 0133). A bot's private
// chat with the person in Telegram is its Telegram conversation: a third
// place for entries, beside the bot's conversation and the rooms
// (`entries.telegram_bot_id`), and a third audience a turn speaks to
// (`telegram`), beside `conversation` and `room`.
//
// The audience is a column of ten tables, each with a check that names the
// two there were, and table checks also name the column, so SQLite cannot
// drop or replace it in place. An entry's place is three columns now, of
// which exactly one is set, and its table check names the two there were.
// So each of these tables is rebuilt as SQLite describes it: a new table in
// the final shape, the rows copied, the old one dropped and the new one
// renamed in its place, its indexes and triggers made again. The final shape
// is the table's own, as `sqlite_schema` keeps it, with only those checks
// changed, and each change must find the text it changes: a table whose text
// differs from what the migrations before wrote fails here rather than lose
// a check. The migrator runs with foreign keys off and checks them before it
// commits (`migrate`), so dropping the old table deletes nothing that
// references it, and every reference names the new table once it takes the
// name. No trigger or view of another table names any of them.
//
// Then Telegram's own tables:
// - `telegram_hub`: the person's own bot, which links their account and
//   creates their bots' Telegram bots, and the next update it reads. Its
//   token is in the channels' own file (`ChannelTokens`), never here.
// - `telegram_account`: the person's Telegram account, linked through the
//   hub, the language J3 Bots writes to it in (its app's), and the device
//   that stands for it, which revoking unlinks.
// - `telegram_link_codes`: the hash of each one-time code a link carries,
//   until it is used or expires.
// - `telegram_conversations`: a bot's Telegram conversation, with its read
//   mark: it stays when the bot's Telegram bot goes.
// - `telegram_bots`: a bot's Telegram bot, how it is doing, the next update
//   it reads, when it last read one, and the last change of its conversation
//   delivered to Telegram (`delivered_seq`, of `changes`).
// - `telegram_creating`: the bot whose Telegram bot the hub waits for the
//   person to confirm, until it expires.
// - `telegram_messages`: the Telegram message of each part of an entry,
//   which an edit, a reply and a quote find, and the bot's reaction set on
//   it in Telegram.
// - `telegram_undelivered`: an entry of which Telegram refused a part for
//   good, which the person can have sent again from the apps (`retry` once
//   they asked, until the outbox has tried).
//
// And `attachments.transcript`: a voice message's words, as the server wrote
// them down for its bot (`AttachmentTranscript`, as JSON), or why it has
// none; null for any other file.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const AUDIENCE = {
    from: "audience IN ('conversation', 'room')",
    to: "audience IN ('conversation', 'room', 'telegram')",
  };
  const rebuild = Effect.fn("Migration0084.rebuild")(function* (
    table: string,
    edits: ReadonlyArray<{ readonly from: string; readonly to: string }>,
    copied: string | null = null,
  ) {
    const rows = yield* sql<{ readonly type: string; readonly sql: string | null }>`
      SELECT type, sql FROM sqlite_schema WHERE tbl_name = ${table} ORDER BY type DESC
    `;
    const created = rows.find((row) => row.type === "table")?.sql;
    if (created === undefined || created === null) {
      return yield* Effect.die(`The table ${table} is not there to rebuild`);
    }
    let shape = created.replace(
      new RegExp(`^CREATE TABLE ${table} \\(`),
      `CREATE TABLE ${table}_rebuilt (`,
    );
    if (shape === created) return yield* Effect.die(`The table ${table} reads as made elsewhere`);
    for (const edit of edits) {
      if (!shape.includes(edit.from)) {
        return yield* Effect.die(`The table ${table} has no check \`${edit.from}\``);
      }
      shape = shape.split(edit.from).join(edit.to);
    }
    // Its indexes and triggers, made again once it has its name back. An
    // index SQLite makes for a key has no text, and comes back with the key.
    const after = rows.flatMap((row) =>
      row.type !== "table" && row.sql !== null ? [row.sql] : [],
    );
    // A key that counts up keeps counting from where it was, past rows deleted.
    const counted = yield* sql<{ readonly seq: number }>`
      SELECT seq FROM sqlite_sequence WHERE name = ${table}
    `;
    yield* sql.unsafe(shape);
    const columns = copied ?? "*";
    yield* sql.unsafe(
      `INSERT INTO ${table}_rebuilt${copied === null ? "" : ` (${copied})`} SELECT ${columns} FROM ${table}`,
    );
    yield* sql.unsafe(`DROP TABLE ${table}`);
    yield* sql.unsafe(`ALTER TABLE ${table}_rebuilt RENAME TO ${table}`);
    for (const { seq } of counted) {
      yield* sql`UPDATE sqlite_sequence SET seq = MAX(seq, ${seq}) WHERE name = ${table}`;
    }
    for (const statement of after) yield* sql.unsafe(statement);
  });

  for (const table of [
    "ask_cards",
    "browser_help_cards",
    "connector_app_contexts",
    "connector_asks",
    "dispatches",
    "secret_asks",
    "tool_calls",
    "turns",
    "wakes",
  ]) {
    yield* rebuild(table, [AUDIENCE]);
  }
  yield* rebuild("sessions", [
    {
      from: "admitted_audience IN ('conversation', 'room')",
      to: "admitted_audience IN ('conversation', 'room', 'telegram')",
    },
  ]);

  // A bot's Telegram conversation, before the entries that name it.
  yield* sql`
    CREATE TABLE telegram_conversations (
      bot_id TEXT PRIMARY KEY REFERENCES bots (id) ON DELETE CASCADE,
      read_through_order INTEGER,
      created_at TEXT NOT NULL
    )
  `;

  // The entries keep every column, and gain the third place after the ones
  // there are; only the check of which is set changes.
  const [{ columns } = { columns: "" }] = yield* sql<{ readonly columns: string }>`
    SELECT group_concat(name, ', ') AS columns FROM pragma_table_info('entries')
  `;
  if (columns === "") return yield* Effect.die("The entries have no columns");
  yield* sql`DROP TRIGGER entries_fixed_place`;
  yield* rebuild(
    "entries",
    [
      {
        from: "CHECK ((conversation_bot_id IS NULL) <> (room_id IS NULL))",
        to: `telegram_bot_id TEXT REFERENCES telegram_conversations (bot_id) ON DELETE CASCADE,
      CHECK (
        (conversation_bot_id IS NOT NULL) + (room_id IS NOT NULL) + (telegram_bot_id IS NOT NULL) = 1
      )`,
      },
    ],
    columns,
  );
  yield* sql`
    CREATE UNIQUE INDEX entries_telegram ON entries (telegram_bot_id, position)
    WHERE telegram_bot_id IS NOT NULL
  `;
  yield* sql`
    CREATE TRIGGER entries_fixed_place
    BEFORE UPDATE OF conversation_bot_id, room_id, telegram_bot_id, position, kind ON entries
    BEGIN
      SELECT RAISE(ABORT, 'an entry keeps its target, its place and its kind');
    END
  `;

  const STATE = "state IN ('active', 'token-revoked', 'conflict', 'unreachable')";
  yield* sql`
    CREATE TABLE telegram_hub (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      telegram_id INTEGER NOT NULL,
      username TEXT NOT NULL,
      name TEXT NOT NULL,
      can_manage_bots INTEGER NOT NULL CHECK (can_manage_bots IN (0, 1)),
      state TEXT NOT NULL DEFAULT 'active' CHECK (${sql.literal(STATE)}),
      next_update_id INTEGER NOT NULL DEFAULT 0 CHECK (next_update_id >= 0),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;
  yield* sql`
    CREATE TABLE telegram_account (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      telegram_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      username TEXT,
      language TEXT NOT NULL,
      device_id TEXT NOT NULL UNIQUE REFERENCES devices (id) ON DELETE CASCADE,
      linked_at TEXT NOT NULL
    )
  `;
  yield* sql`
    CREATE TABLE telegram_link_codes (
      code_hash TEXT PRIMARY KEY,
      expires_at TEXT NOT NULL
    )
  `;
  yield* sql`
    CREATE TABLE telegram_bots (
      bot_id TEXT PRIMARY KEY REFERENCES telegram_conversations (bot_id) ON DELETE CASCADE,
      telegram_id INTEGER NOT NULL UNIQUE,
      username TEXT NOT NULL,
      managed INTEGER NOT NULL CHECK (managed IN (0, 1)),
      state TEXT NOT NULL DEFAULT 'active' CHECK (${sql.literal(STATE)}),
      blocked INTEGER NOT NULL DEFAULT 0 CHECK (blocked IN (0, 1)),
      next_update_id INTEGER NOT NULL DEFAULT 0 CHECK (next_update_id >= 0),
      polled_at TEXT,
      delivered_seq INTEGER NOT NULL CHECK (delivered_seq >= 0),
      profile_digest TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;
  yield* sql`
    CREATE TABLE telegram_creating (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      bot_id TEXT NOT NULL REFERENCES bots (id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL
    )
  `;
  yield* sql`
    CREATE TABLE telegram_messages (
      entry_id TEXT NOT NULL REFERENCES entries (id) ON DELETE CASCADE,
      part INTEGER NOT NULL CHECK (part >= 0),
      bot_id TEXT NOT NULL REFERENCES telegram_bots (bot_id) ON DELETE CASCADE,
      message_id INTEGER NOT NULL,
      reaction TEXT,
      PRIMARY KEY (entry_id, part),
      UNIQUE (bot_id, message_id)
    )
  `;
  yield* sql`
    CREATE TABLE telegram_undelivered (
      entry_id TEXT PRIMARY KEY REFERENCES entries (id) ON DELETE CASCADE,
      bot_id TEXT NOT NULL REFERENCES telegram_bots (bot_id) ON DELETE CASCADE,
      retry INTEGER NOT NULL DEFAULT 0 CHECK (retry IN (0, 1)),
      failed_at TEXT NOT NULL
    )
  `;
  yield* sql`CREATE INDEX telegram_undelivered_by_bot ON telegram_undelivered (bot_id, failed_at)`;
  yield* sql`ALTER TABLE attachments ADD COLUMN transcript TEXT`;
});
