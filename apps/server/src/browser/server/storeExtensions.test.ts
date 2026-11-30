// SPDX-License-Identifier: AGPL-3.0-or-later
import * as NodeServices from "@effect/platform-node/NodeServices";
import { ExtensionManifestJson } from "@j3-bots/browser/extensions";
import { type FakeStore, makeFakeStore, pair } from "@j3-bots/browser/testing";
import { type BrowserExtensionId, type BrowserStoreExtension, DeviceId } from "@j3-bots/contracts";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { ServerConfig } from "../../config.ts";
import * as Layout from "../../Layout.ts";
import * as TestDatabase from "../../testing/database.ts";
import { makeFollowedExtensions } from "./storeExtensions.ts";

const layer = Layout.layer.pipe(
  Layer.provideMerge(TestDatabase.layer),
  Layer.provideMerge(NodeServices.layer),
);

const DESKTOP = DeviceId.make("desktop-1");
const decodeManifest = Schema.decodeUnknownEffect(ExtensionManifestJson);

const followedWith = (store: FakeStore) =>
  Effect.gen(function* () {
    const { home } = yield* ServerConfig;
    const files = yield* Layout.Layout;
    return yield* makeFollowedExtensions({
      home,
      files,
      client: store.client,
      publisher: store.publisher,
    });
  });

/** The version of the extension in each folder the browser is given. */
const versionsIn = (folders: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    return yield* Effect.forEach(folders, (folder) =>
      fs.readFileString(path.join(folder, "manifest.json")).pipe(
        Effect.flatMap(decodeManifest),
        Effect.map((manifest) => manifest.version),
      ),
    );
  });

/** What a desktop that runs `id` at `version`, agreed to use `permissions`, tells. */
const runs = (
  id: BrowserExtensionId,
  version: string,
  permissions: ReadonlyArray<string>,
): BrowserStoreExtension => ({ id, version, permissions, hosts: [] });

describe("the extensions from the store the server's browser follows", () => {
  it.effect("runs the version a desktop runs, and asks the store nothing once it has it", () =>
    Effect.gen(function* () {
      const store = makeFakeStore();
      const id = store.put(pair("rsa"), {
        manifest_version: 3,
        name: "T",
        version: "1.0",
        permissions: ["storage"],
      });
      const followed = yield* followedWith(store);
      yield* followed.heard(DESKTOP, [runs(id, "1.0", ["storage"])]);
      assert.deepStrictEqual(yield* versionsIn(yield* followed.ready), ["1.0"]);
      assert.deepStrictEqual(yield* versionsIn(yield* followed.ready), ["1.0"]);
      assert.strictEqual(store.asks(), 1);
      assert.deepStrictEqual(store.downloads(), [id]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "waits for a desktop to run a version that asks for more than the person agreed to",
    () =>
      Effect.gen(function* () {
        const store = makeFakeStore();
        const id = store.put(pair("rsa"), {
          manifest_version: 3,
          name: "T",
          version: "2.0",
          permissions: ["storage", "tabs"],
        });
        const followed = yield* followedWith(store);
        yield* followed.heard(DESKTOP, [runs(id, "1.0", ["storage"])]);
        assert.deepStrictEqual(yield* followed.ready, []);
        // The person said yes to it on the desktop, which runs it now.
        yield* followed.heard(DESKTOP, [runs(id, "2.0", ["storage", "tabs"])]);
        yield* TestClock.adjust("1 hour");
        assert.deepStrictEqual(yield* versionsIn(yield* followed.ready), ["2.0"]);
      }).pipe(Effect.provide(layer)),
  );

  it.effect("never downloads one Google withdrew, and drops one no desktop runs any more", () =>
    Effect.gen(function* () {
      const store = makeFakeStore();
      const withdrawn = store.put(
        pair("rsa"),
        { manifest_version: 3, name: "W", version: "1.0" },
        { withdrawn: "malware" },
      );
      const kept = store.put(pair("rsa"), { manifest_version: 3, name: "K", version: "1.0" });
      const followed = yield* followedWith(store);
      yield* followed.heard(DESKTOP, [runs(withdrawn, "1.0", []), runs(kept, "1.0", [])]);
      const [folder, ...others] = yield* followed.ready;
      assert.deepStrictEqual(others, []);
      assert.deepStrictEqual(store.downloads(), [kept]);
      // The person removed it on the desktop, or turned it off.
      yield* followed.heard(DESKTOP, []);
      assert.deepStrictEqual(yield* followed.ready, []);
      assert.isFalse(yield* (yield* FileSystem.FileSystem).exists(folder ?? ""));
    }).pipe(Effect.provide(layer)),
  );

  it.effect("asks a store that did not answer again only an hour later", () =>
    Effect.gen(function* () {
      const store = makeFakeStore();
      const id = store.put(pair("rsa"), { manifest_version: 3, name: "T", version: "1.0" });
      store.reachable(false);
      const followed = yield* followedWith(store);
      yield* followed.heard(DESKTOP, [runs(id, "1.0", [])]);
      assert.deepStrictEqual(yield* followed.ready, []);
      yield* TestClock.adjust("59 minutes");
      assert.deepStrictEqual(yield* followed.ready, []);
      assert.strictEqual(store.asks(), 1);
      store.reachable(true);
      yield* TestClock.adjust("1 minute");
      assert.deepStrictEqual(yield* versionsIn(yield* followed.ready), ["1.0"]);
      assert.strictEqual(store.asks(), 2);
    }).pipe(Effect.provide(layer)),
  );
});
