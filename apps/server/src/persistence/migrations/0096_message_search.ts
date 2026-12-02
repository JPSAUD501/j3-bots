// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// The words of every message, searchable (decision 0153): an SQLite FTS5
// index, `message_search`, of each message the person or a bot wrote, in a
// bot's conversation, its Telegram conversation or a room. Its rowid is the
// entry's `seq`, which no rebuild of `entries` changes, and it keeps two
// columns: the message's `text`, and `quotes`, the words of what it quotes
// (each passage, or the opening of a message replied to whole, and the
// person's comment on it), one after the other. J3 Bots' own messages are
// not in it, nor any other kind of entry.
//
// The index keeps its own copy of the words. One that read them from the
// entries (external content) would read them through a view of `body_json`,
// and a view that names `entries` stops a later migration from rebuilding
// that table as 0084 does: SQLite refuses to rename a table while a view in
// the schema names one that is gone.
//
// Triggers keep it in step with the entries: an entry written adds its
// message, one deleted takes it out, and a change of a message's words, and
// only that, replaces them.
//
// `unicode61 remove_diacritics 2` folds case and accents, so "acao" finds
// "ação" and "ACAO". There is no stemming: no tokenizer FTS5 has stems
// Portuguese, and English stemming would find the wrong words in it.
//
// Every message already written goes in here.

/** The words a message quotes, from its body, as the index keeps them. */
const quotesOf = (body: string) => `(
  SELECT group_concat(
    trim(
      coalesce(json_extract(quote.value, '$.quoted.text'), '') || ' ' ||
      coalesce(json_extract(quote.value, '$.quoted.opening'), '') || ' ' ||
      coalesce(json_extract(quote.value, '$.comment'), '')
    ),
    char(10)
  )
  FROM json_each(${body}, '$.quotes') AS quote
)`;

/** A message's text, from its body. */
const textOf = (body: string) => `coalesce(json_extract(${body}, '$.text'), '')`;

/** Whether an entry is a message the index holds. */
const indexed = (row: string) => `${row}.kind = 'message' AND ${row}.author_kind <> 'system'`;

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE VIRTUAL TABLE message_search USING fts5(
      text, quotes, tokenize = 'unicode61 remove_diacritics 2'
    )
  `;
  yield* sql.unsafe(`
    CREATE TRIGGER message_search_added AFTER INSERT ON entries
    WHEN ${indexed("NEW")}
    BEGIN
      INSERT INTO message_search (rowid, text, quotes)
      VALUES (NEW.seq, ${textOf("NEW.body_json")}, ${quotesOf("NEW.body_json")});
    END
  `);
  yield* sql.unsafe(`
    CREATE TRIGGER message_search_deleted AFTER DELETE ON entries
    WHEN ${indexed("OLD")}
    BEGIN
      DELETE FROM message_search WHERE rowid = OLD.seq;
    END
  `);
  // A message is written again as its delivery changes: its words go in
  // again only when they changed, or when it became one the index holds or
  // stopped being one.
  yield* sql.unsafe(`
    CREATE TRIGGER message_search_changed AFTER UPDATE OF body_json, kind, author_kind ON entries
    WHEN (${indexed("OLD")}) IS NOT (${indexed("NEW")})
      OR ${textOf("OLD.body_json")} IS NOT ${textOf("NEW.body_json")}
      OR ${quotesOf("OLD.body_json")} IS NOT ${quotesOf("NEW.body_json")}
    BEGIN
      DELETE FROM message_search WHERE rowid = OLD.seq;
      INSERT INTO message_search (rowid, text, quotes)
      SELECT NEW.seq, ${textOf("NEW.body_json")}, ${quotesOf("NEW.body_json")}
      WHERE ${indexed("NEW")};
    END
  `);
  yield* sql.unsafe(`
    INSERT INTO message_search (rowid, text, quotes)
    SELECT seq, ${textOf("body_json")}, ${quotesOf("body_json")}
    FROM entries WHERE ${indexed("entries")}
  `);
});
