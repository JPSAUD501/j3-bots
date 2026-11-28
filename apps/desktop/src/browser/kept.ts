// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- what is kept is written as the app quits, after which no fiber runs.
import * as NodeFS from "node:fs";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import { app } from "electron";

// What the browser keeps between launches in a file of its own: read once
// as it starts, written a moment after each change, and once more as the
// app quits.

/** How long changes gather before the file is written. */
const WRITE_DELAY = Duration.seconds(2);

export interface Kept<A> {
  readonly get: () => A;
  /** Keeps `next`, written to the file a moment later. */
  readonly set: (next: A) => void;
}

/** `schema`'s value kept in `file`, `empty` when it has none it reads, for as long as the scope lives. */
export const makeKept = <A, I>(
  file: string,
  schema: Schema.Codec<A, I>,
  empty: A,
): Effect.Effect<Kept<A>, never, Scope.Scope | FileSystem.FileSystem> => {
  const codec = Schema.fromJsonString(Schema.toCodecJson(schema));
  const decode = Schema.decodeUnknownOption(codec);
  const encode = Schema.encodeSync(codec);
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const runFork = Effect.runForkWith(yield* Effect.context<never>());
    let value: A = yield* fs.readFileString(file).pipe(
      Effect.map((text) => Option.getOrElse(decode(text), () => empty)),
      Effect.orElseSucceed(() => empty),
    );
    let writing = false;
    const save = Effect.gen(function* () {
      writing = false;
      const next = `${file}.next`;
      yield* fs.writeFileString(next, encode(value));
      yield* fs.rename(next, file);
    }).pipe(Effect.catch((error) => Effect.logWarning(`Keeping ${file} failed`, error)));
    const write = Effect.andThen(Effect.sleep(WRITE_DELAY), save);
    // A change still waiting to be written as the app quits is written then, before the
    // process ends: Electron ends it on quit without closing this scope, so not in a fiber.
    const saveNow = () => {
      if (!writing) return;
      writing = false;
      try {
        NodeFS.writeFileSync(`${file}.next`, encode(value));
        NodeFS.renameSync(`${file}.next`, file);
      } catch {
        // The changes since the last write are lost; the file before them stays whole.
      }
    };
    yield* Effect.acquireRelease(
      Effect.sync(() => app.on("will-quit", saveNow)),
      () =>
        Effect.sync(() => {
          app.off("will-quit", saveNow);
          saveNow();
        }),
    );
    return {
      get: () => value,
      set: (next) => {
        value = next;
        if (writing) return;
        writing = true;
        runFork(write);
      },
    };
  });
};
