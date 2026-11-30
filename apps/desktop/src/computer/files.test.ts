// SPDX-License-Identifier: AGPL-3.0-or-later
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { COMPUTER_FILE_BYTES } from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { listFolder, readFile, writeFile } from "./files.ts";

/** A folder the person added, and another beside it they did not. */
const folders = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped();
  const added = path.join(root, "added");
  const other = path.join(root, "other");
  yield* fs.makeDirectory(added);
  yield* fs.makeDirectory(other);
  yield* fs.writeFileString(path.join(other, "secret.txt"), "not for bots");
  return { fs, path, added, other };
});

const reasonOf = <A, R>(effect: Effect.Effect<A, { readonly reason: string }, R>) =>
  effect.pipe(
    Effect.flip,
    Effect.map((refused) => refused.reason),
  );

describe("the file tools a bot uses on this computer", () => {
  it.effect("write a new file in a new folder within an added folder, and read it back", () =>
    Effect.gen(function* () {
      const { path, added } = yield* folders;
      const file = path.join(added, "notes", "today.md");
      const written = yield* writeFile([added], file, "olá\n");
      assert.deepStrictEqual(written, { path: file, size: 5 });
      const read = yield* readFile([added], file);
      assert.deepStrictEqual(read, { path: file, size: 5, content: "olá\n" });
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("refuse a path that climbs out of the added folders", () =>
    Effect.gen(function* () {
      const { path, added, other } = yield* folders;
      const climbing = path.join(added, "..", "other", "secret.txt");
      assert.strictEqual(yield* reasonOf(readFile([added], climbing)), "outside");
      assert.strictEqual(yield* reasonOf(writeFile([added], climbing, "x")), "outside");
      assert.strictEqual(yield* reasonOf(listFolder([added], other)), "outside");
      assert.strictEqual(yield* reasonOf(readFile([added], "secret.txt")), "outside");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("refuse a link within an added folder that leads out of it", () =>
    Effect.gen(function* () {
      const { fs, path, added, other } = yield* folders;
      yield* fs.symlink(other, path.join(added, "door"));
      yield* fs.symlink(path.join(other, "secret.txt"), path.join(added, "secret.txt"));
      assert.strictEqual(
        yield* reasonOf(readFile([added], path.join(added, "secret.txt"))),
        "outside",
      );
      assert.strictEqual(
        yield* reasonOf(writeFile([added], path.join(added, "door", "new.txt"), "x")),
        "outside",
      );
      assert.isFalse(yield* fs.exists(path.join(other, "new.txt")));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("refuse to write through a link that leads out to something not there yet", () =>
    Effect.gen(function* () {
      const { fs, path, added, other } = yield* folders;
      // The file a write would make, and the folder it would make it in, both outside.
      const outsideFile = path.join(other, "authorized_keys");
      const outsideFolder = path.join(other, "new");
      yield* fs.symlink(outsideFile, path.join(added, "notes.md"));
      yield* fs.symlink(outsideFolder, path.join(added, "drafts"));
      assert.strictEqual(
        yield* reasonOf(writeFile([added], path.join(added, "notes.md"), "key")),
        "outside",
      );
      assert.strictEqual(
        yield* reasonOf(writeFile([added], path.join(added, "drafts", "today.md"), "x")),
        "outside",
      );
      assert.strictEqual(
        yield* reasonOf(readFile([added], path.join(added, "notes.md"))),
        "outside",
      );
      assert.isFalse(yield* fs.exists(outsideFile));
      assert.isFalse(yield* fs.exists(outsideFolder));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("refuse a file that is not text, or too large to read whole", () =>
    Effect.gen(function* () {
      const { fs, path, added } = yield* folders;
      const binary = path.join(added, "image.bin");
      yield* fs.writeFile(binary, new Uint8Array([0x89, 0x50, 0x00, 0x47]));
      assert.strictEqual(yield* reasonOf(readFile([added], binary)), "binary");
      const large = path.join(added, "large.txt");
      yield* fs.writeFileString(large, "x".repeat(COMPUTER_FILE_BYTES + 1));
      assert.strictEqual(yield* reasonOf(readFile([added], large)), "too-large");
      assert.strictEqual(
        yield* reasonOf(readFile([added], path.join(added, "missing.txt"))),
        "not-found",
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("list a folder by name, saying which entries are links", () =>
    Effect.gen(function* () {
      const { fs, path, added, other } = yield* folders;
      yield* fs.writeFileString(path.join(added, "b.txt"), "bee");
      yield* fs.makeDirectory(path.join(added, "a"));
      yield* fs.symlink(other, path.join(added, "c"));
      const listed = yield* listFolder([added], added);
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
