// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { MAX_FOLDERS } from "@j3-bots/contracts";

// The folders the person picked in this app for bots to watch (decision
// 0130), kept in one file between launches. The app lists and reads only
// these for the server: a folder the server asks for that is not here is
// refused, so the server never gets anything else of this computer.

const Given = Schema.Struct({
  paths: Schema.Array(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4096))).check(
    Schema.isMaxLength(MAX_FOLDERS),
  ),
});
type Given = typeof Given.Type;

const decodeGiven = Schema.decodeUnknownOption(Schema.fromJsonString(Given));
const encodeGiven = Schema.encodeSync(Schema.fromJsonString(Given));

export interface GivenFolders {
  /** Whether the person picked `path` in this app. */
  readonly has: (path: string) => Effect.Effect<boolean>;
  /** Keeps `path` as picked; the oldest goes once `MAX_FOLDERS` are kept. */
  readonly add: (path: string) => Effect.Effect<void>;
  /** Forgets `path`: the app no longer lists or reads it. */
  readonly remove: (path: string) => Effect.Effect<void>;
}

/** The folders kept in `file`, as `path.resolve` writes them. */
export const makeGivenFolders = (
  file: string,
): Effect.Effect<GivenFolders, never, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const read: Given = yield* fs.readFileString(file).pipe(
      Effect.map((text) => Option.getOrElse(decodeGiven(text), (): Given => ({ paths: [] }))),
      Effect.orElseSucceed((): Given => ({ paths: [] })),
    );
    let paths: ReadonlyArray<string> = read.paths;
    const lock = Semaphore.makeUnsafe(1);
    const save = Effect.fn("GivenFolders.save")(
      function* (next: ReadonlyArray<string>) {
        paths = next;
        yield* fs.writeFileString(`${file}.next`, encodeGiven({ paths: next }));
        yield* fs.rename(`${file}.next`, file);
      },
      Effect.catch((error) => Effect.logWarning("Keeping the folders picked failed", error)),
      lock.withPermits(1),
    );
    return {
      has: (given) => Effect.sync(() => paths.includes(path.resolve(given))),
      add: (given) =>
        Effect.suspend(() => {
          const resolved = path.resolve(given);
          if (paths.includes(resolved)) return Effect.void;
          return save([...paths, resolved].slice(-MAX_FOLDERS));
        }),
      remove: (given) =>
        Effect.suspend(() => {
          const resolved = path.resolve(given);
          return paths.includes(resolved)
            ? save(paths.filter((kept) => kept !== resolved))
            : Effect.void;
        }),
    };
  });
