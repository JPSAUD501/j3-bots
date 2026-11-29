// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- a key pair for a test extension, which only node:crypto makes.
import * as NodeCrypto from "node:crypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { strToU8, zipSync } from "fflate";
import { installExtensionArchive } from "./install.ts";
import { ExtensionManifestJson, extensionIdOf } from "./manifest.ts";

const keyOf = () =>
  new Uint8Array(
    NodeCrypto.generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey.export({
      type: "spki",
      format: "der",
    }),
  );

const MANIFEST = { manifest_version: 3, name: "Test", version: "1.0", permissions: ["storage"] };
const MANIFEST_TEXT = JSON.stringify(MANIFEST);
/** The manifest, naming a key of its own. */
const manifestNaming = (key: Uint8Array) =>
  JSON.stringify({ ...MANIFEST, key: Buffer.from(key).toString("base64") });

/** A folder for the test, with an archive of `files` in it. */
const withArchive = (files: Record<string, string>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const folder = yield* fs.makeTempDirectoryScoped({ prefix: "j3-extension-test-" });
    const archive = path.join(folder, "extension.zip");
    yield* fs.writeFile(
      archive,
      zipSync(
        Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)])),
      ),
    );
    return { archive, into: path.join(folder, "installed") };
  });

const decodeManifest = Schema.decodeUnknownEffect(ExtensionManifestJson);

it.effect("installs an archive with its key in the manifest, under the id the key gives", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const key = keyOf();
    const id = extensionIdOf(key);
    const { archive, into } = yield* withArchive({
      "manifest.json": MANIFEST_TEXT,
      "js/background.js": "self.ok = true;",
    });
    yield* installExtensionArchive({ archive, into, id, key });
    const written = yield* decodeManifest(
      yield* fs.readFileString(path.join(into, "manifest.json")),
    );
    assert.strictEqual(written.key, Buffer.from(key).toString("base64"));
    assert.deepStrictEqual(written.permissions, ["storage"]);
    assert.strictEqual(
      yield* fs.readFileString(path.join(into, "js", "background.js")),
      "self.ok = true;",
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("refuses a key that is not the extension's, and an archive that is not one", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const key = keyOf();
    const id = extensionIdOf(key);
    const { archive, into } = yield* withArchive({ "manifest.json": MANIFEST_TEXT });
    const wrong = yield* installExtensionArchive({ archive, into, id, key: keyOf() }).pipe(
      Effect.flip,
    );
    assert.strictEqual(wrong.reason, "id");
    assert.isFalse(yield* fs.exists(into));

    const named = yield* withArchive({
      "manifest.json": manifestNaming(keyOf()),
    });
    const other = yield* installExtensionArchive({ ...named, id, key }).pipe(Effect.flip);
    assert.strictEqual(other.reason, "id");

    const empty = yield* withArchive({ "readme.txt": "no manifest" });
    const none = yield* installExtensionArchive({ ...empty, id, key }).pipe(Effect.flip);
    assert.strictEqual(none.reason, "manifest");
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("keeps the installed version until a new one is unpacked whole", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const key = keyOf();
    const id = extensionIdOf(key);
    const first = yield* withArchive({ "manifest.json": MANIFEST_TEXT });
    yield* installExtensionArchive({ ...first, id, key });
    const broken = yield* withArchive({ "manifest.json": "{ not json" });
    yield* installExtensionArchive({ archive: broken.archive, into: first.into, id, key }).pipe(
      Effect.flip,
    );
    const kept = yield* decodeManifest(
      yield* fs.readFileString(path.join(first.into, "manifest.json")),
    );
    assert.strictEqual(kept.version, "1.0");
    assert.isFalse(yield* fs.exists(`${first.into}.staging`));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
