// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// A routine can run when a file arrives in a folder the person gave bots
// (decision 0130).
//
// `folders` holds the folders the person gave: each by its name, which a
// bot names it by, and its path on its computer: the server's own when
// `device_id` is null, else the device whose desktop app lists it. A device
// that is forgotten takes its folders with it.
//
// `routine_folder_watches` holds where each folder watch stands: the trigger
// it was set for (`trigger_key`), so a new one starts afresh; watching,
// waiting for its computer, or stopped (and why), and since when; the last
// file that arrived and when; the folder's listing as the watch last saw it
// and its digest, both null until its first look, which only sets where the
// watch starts from; the new files that have not held still yet
// (`settling_json`); the files that arrived and wait for a run, and when that
// run is due (`batch_json`, `batch_at`); and when it looks next.
//
// A run of a folder routine keeps the names of the files it was started
// for (`routine_runs.files_json`), which its routine's runs list.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE folders (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      device_id TEXT REFERENCES devices (id) ON DELETE CASCADE,
      path TEXT NOT NULL,
      added_at TEXT NOT NULL
    )
  `;
  yield* sql`CREATE UNIQUE INDEX folders_place ON folders (IFNULL(device_id, ''), path)`;

  yield* sql`
    CREATE TABLE routine_folder_watches (
      routine_id TEXT PRIMARY KEY REFERENCES routines (id) ON DELETE CASCADE,
      trigger_key TEXT NOT NULL,
      state TEXT NOT NULL CHECK (state IN ('watching', 'waiting', 'stopped')),
      wait_reason TEXT CHECK (wait_reason IN ('computer-away')),
      stop_reason TEXT
        CHECK (stop_reason IN ('folder-gone', 'too-many-files', 'not-given', 'folder-removed')),
      state_since TEXT NOT NULL,
      last_file TEXT,
      last_file_at TEXT,
      listing_json TEXT,
      digest TEXT,
      settling_json TEXT,
      batch_json TEXT,
      batch_at TEXT,
      next_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      CHECK ((state = 'waiting') = (wait_reason IS NOT NULL)),
      CHECK ((state = 'stopped') = (stop_reason IS NOT NULL)),
      CHECK ((batch_json IS NULL) = (batch_at IS NULL))
    )
  `;
  yield* sql`CREATE INDEX routine_folder_watches_due ON routine_folder_watches (next_at)`;
  yield* sql`ALTER TABLE routine_runs ADD COLUMN files_json TEXT`;
});
