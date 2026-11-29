// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- the test makes a real folder on this computer's disk.
import * as NodeFs from "node:fs";
import * as NodeOs from "node:os";
import * as NodePath from "node:path";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { nodeFolderHost } from "./nodeHost.ts";

/** A folder of its own for the test, gone after it. */
const folder = Effect.acquireRelease(
  Effect.sync(() => NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), "j3-folder-"))),
  (made) => Effect.sync(() => NodeFs.rmSync(made, { recursive: true, force: true })),
);

const hostOf = (given: string) =>
  nodeFolderHost({
    given: (path) => Effect.succeed(path === given),
  });

describe("a folder on this computer", () => {
  it.effect("lists its files only, and answers unchanged while they are", () =>
    Effect.gen(function* () {
      const path = yield* folder;
      NodeFs.writeFileSync(NodePath.join(path, "statement.pdf"), "pdf");
      NodeFs.mkdirSync(NodePath.join(path, "old"));
      const host = hostOf(path);

      const listed = yield* host.list(path, null);
      assert.strictEqual(listed._tag, "listed");
      if (listed._tag !== "listed") return;
      assert.deepStrictEqual(
        listed.entries.map((entry) => [entry.name, entry.size]),
        [["statement.pdf", 3]],
      );
      assert.strictEqual((yield* host.list(path, listed.digest))._tag, "unchanged");

      NodeFs.writeFileSync(NodePath.join(path, "scan.png"), "png!");
      assert.strictEqual((yield* host.list(path, listed.digest))._tag, "listed");
    }).pipe(Effect.scoped),
  );

  it.effect("refuses a folder it does not give, and reads nothing outside the one it does", () =>
    Effect.gen(function* () {
      const path = yield* folder;
      const other = yield* folder;
      NodeFs.writeFileSync(NodePath.join(other, "secret.txt"), "secret");
      const host = hostOf(path);

      const refused = yield* Effect.flip(host.list(other, null));
      assert.strictEqual(refused.reason, "not-given");
      const outside = yield* Effect.flip(
        Stream.runCollect(host.read(path, `../${NodePath.basename(other)}/secret.txt`)),
      );
      assert.strictEqual(outside.reason, "gone");
    }).pipe(Effect.scoped),
  );

  it.effect("reads a file's bytes as they are", () =>
    Effect.gen(function* () {
      const path = yield* folder;
      const bytes = new Uint8Array(1024 * 1024 + 7).map((_, index) => index % 251);
      NodeFs.writeFileSync(NodePath.join(path, "photo.jpg"), bytes);

      const pieces = yield* Stream.runCollect(hostOf(path).read(path, "photo.jpg"));
      const read = Buffer.concat(pieces);
      assert.strictEqual(read.length, bytes.length);
      assert.isTrue(read.equals(bytes));
    }).pipe(Effect.scoped),
  );
});
