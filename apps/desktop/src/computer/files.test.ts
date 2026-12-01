// SPDX-License-Identifier: AGPL-3.0-or-later
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { COMPUTER_FILE_BYTES } from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { listFolder, readFile, writeFile } from "./files.ts";

/** A folder of the person's, and another beside it. */
const folders = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped();
  const added = path.join(root, "added");
  const other = path.join(root, "other");
  yield* fs.makeDirectory(added);
  yield* fs.makeDirectory(other);
  return { fs, path, added, other };
});

const reasonOf = <A, R>(effect: Effect.Effect<A, { readonly reason: string }, R>) =>
  effect.pipe(
    Effect.flip,
    Effect.map((refused) => refused.reason),
  );

describe("the file tools a bot uses on this computer", () => {
  it.effect("write a new file in a new folder, and read it back", () =>
    Effect.gen(function* () {
      const { path, added } = yield* folders;
      const file = path.join(added, "notes", "today.md");
      const written = yield* writeFile(file, "olá\n");
      assert.deepStrictEqual(written, { path: file, size: 5 });
      const read = yield* readFile(file);
      assert.deepStrictEqual(read, { path: file, size: 5, content: "olá\n" });
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("refuse a path that is not absolute", () =>
    Effect.gen(function* () {
      yield* folders;
      const refusals = [
        yield* Effect.flip(readFile("notes.md")),
        yield* Effect.flip(listFolder(".")),
        yield* Effect.flip(writeFile("notes.md", "x")),
      ];
      for (const { reason, detail } of refusals) {
        assert.deepStrictEqual(
          { reason, detail },
          {
            reason: "failed",
            detail: "Give an absolute path.",
          },
        );
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("refuse a file that is not text, or too large to read whole", () =>
    Effect.gen(function* () {
      const { fs, path, added } = yield* folders;
      const binary = path.join(added, "image.bin");
      yield* fs.writeFile(binary, new Uint8Array([0x89, 0x50, 0x00, 0x47]));
      assert.strictEqual(yield* reasonOf(readFile(binary)), "binary");
      const large = path.join(added, "large.txt");
      yield* fs.writeFileString(large, "x".repeat(COMPUTER_FILE_BYTES + 1));
      assert.strictEqual(yield* reasonOf(readFile(large)), "too-large");
      assert.strictEqual(yield* reasonOf(readFile(path.join(added, "missing.txt"))), "not-found");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("list a folder by name, saying which entries are links", () =>
    Effect.gen(function* () {
      const { fs, path, added, other } = yield* folders;
      yield* fs.writeFileString(path.join(added, "b.txt"), "bee");
      yield* fs.makeDirectory(path.join(added, "a"));
      yield* fs.symlink(other, path.join(added, "c"));
      const listed = yield* listFolder(added);
      assert.deepStrictEqual(
        listed.entries.map(({ name, kind, size }) => ({ name, kind, size })),
        [
          { name: "a", kind: "folder", size: null },
          { name: "b.txt", kind: "file", size: 3 },
          { name: "c", kind: "link", size: null },
        ],
      );
      assert.isFalse(listed.cut);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
