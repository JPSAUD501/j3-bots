// SPDX-License-Identifier: AGPL-3.0-or-later
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// The person's bookmarks (decision 0112): a tree under two folders that are
// always there, the bar and the other bookmarks, each bookmark and folder in
// its parent's order. `added_by` names who added it, the person or a bot;
// `owner_bot` marks the one folder a bot adds to. A bot deleted leaves its
// bookmarks and its folder to the person.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE bookmarks (
      id TEXT PRIMARY KEY,
      parent_id TEXT REFERENCES bookmarks (id) ON DELETE CASCADE,
      position INTEGER NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('root', 'folder', 'link')),
      title TEXT NOT NULL,
      url TEXT,
      added_by TEXT NOT NULL CHECK (added_by IN ('person', 'bot')),
      added_by_bot TEXT REFERENCES bots (id) ON DELETE SET NULL,
      owner_bot TEXT REFERENCES bots (id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      CHECK ((kind = 'root') = (parent_id IS NULL)),
      CHECK ((kind = 'link') = (url IS NOT NULL)),
      CHECK (owner_bot IS NULL OR kind = 'folder')
    )
  `;
  yield* sql`CREATE INDEX bookmarks_by_parent ON bookmarks (parent_id, position)`;
  yield* sql`CREATE UNIQUE INDEX bookmarks_bot_folder ON bookmarks (owner_bot)`;
  const now = DateTime.formatIso(yield* DateTime.now);
  yield* sql`
    INSERT INTO bookmarks (id, parent_id, position, kind, title, added_by, created_at, updated_at)
    VALUES
      ('bookmarks_bar', NULL, 0, 'root', '', 'person', ${now}, ${now}),
      ('bookmarks_other', NULL, 1, 'root', '', 'person', ${now}, ${now})
  `;
});
