// SPDX-License-Identifier: AGPL-3.0-or-later
import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Reactivity from "effect/reactivity/Reactivity";

// Another browser's databases are read from a copy: the browser may have
// them open, and it never finds anything of the app's in its files. The copy
// is in a folder private to the user, removed with the scope.

/** A profile's file could not be read: the browser removed it, or it is damaged. */
export class ImportUnreadable extends Schema.TaggedError<ImportUnreadable>()("ImportUnreadable", {
  detail: Schema.String,
}) {}

/**
 * The SQLite database at `file`, copied with its journal and write-ahead log
 * where they are, open for as long as the scope lasts.
 */
export const openCopy = Effect.fn("BrowserImport.openCopy")(
  function* (file: string) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const folder = yield* fs.makeTempDirectoryScoped({ prefix: "j3-import-" });
    const copy = path.join(folder, path.basename(file));
    yield* fs.copyFile(file, copy);
    for (const suffix of ["-wal", "-journal"]) {
      if (yield* fs.exists(`${file}${suffix}`))
        yield* fs.copyFile(`${file}${suffix}`, `${copy}${suffix}`);
    }
    return yield* SqliteClient.make({ filename: copy });
  },
  Effect.provide(Reactivity.layer),
  Effect.mapError((error) => new ImportUnreadable({ detail: error.message })),
);
