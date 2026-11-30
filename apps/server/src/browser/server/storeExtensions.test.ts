// SPDX-License-Identifier: AGPL-3.0-or-later
import * as NodeServices from "@effect/platform-node/NodeServices";
import { ExtensionManifestJson } from "@j3-bots/browser/extensions";
import { type FakeStore, makeFakeStore, pair } from "@j3-bots/browser/testing";
import { type BrowserExtensionId, type BrowserStoreExtension, DeviceId } from "@j3-bots/contracts";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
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

/** Waits, on the clock of the world, until the store has seen what the test waits for. */
const until = (seen: () => boolean) =>
  Effect.gen(function* () {
    while (!seen()) yield* TestClock.withLive(Effect.sleep("5 millis"));
  });

/** What a desktop that runs `id` at `version`, agreed to use `permissions`, tells. */
const runs = (
  id: BrowserExtensionId,
  version: string,
  permissions: ReadonlyArray<string>,
): BrowserStoreExtension => ({ id, version, permissions, hosts: [] });

describe("the extensions from the store the server's browser follows", () => {
  it.effect("asks the store about them all in one question, and not again within the hour", () =>
    Effect.gen(function* () {
      const store = makeFakeStore();
      const one = store.put(pair("rsa"), {
        manifest_version: 3,
        name: "T",
        version: "1.0",
        permissions: ["storage"],
      });
      const two = store.put(pair("rsa"), { manifest_version: 3, name: "U", version: "3.1" });
      const followed = yield* followedWith(store);
      yield* followed.heard(DESKTOP, [runs(one, "1.0", ["storage"]), runs(two, "3.1", [])]);
      assert.deepStrictEqual(yield* versionsIn(yield* followed.ready), ["1.0", "3.1"]);
      assert.deepStrictEqual(yield* versionsIn(yield* followed.ready), ["1.0", "3.1"]);
      assert.strictEqual(store.asks(), 1);
      assert.deepStrictEqual(store.downloads(), [one, two]);
      yield* TestClock.adjust("1 hour");
      yield* followed.ready;
      assert.strictEqual(store.asks(), 2);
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
      store.reachable("fails");
      const followed = yield* followedWith(store);
      yield* followed.heard(DESKTOP, [runs(id, "1.0", [])]);
      assert.deepStrictEqual(yield* followed.ready, []);
      yield* TestClock.adjust("59 minutes");
      assert.deepStrictEqual(yield* followed.ready, []);
      assert.strictEqual(store.asks(), 1);
      store.reachable("answers");
      yield* TestClock.adjust("1 minute");
      assert.deepStrictEqual(yield* versionsIn(yield* followed.ready), ["1.0"]);
      assert.strictEqual(store.asks(), 2);
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "removes one Google withdraws while no desktop is there, and runs it again once lifted",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const store = makeFakeStore();
        const own = pair("rsa");
        const id = store.put(own, { manifest_version: 3, name: "T", version: "1.0" });
        const followed = yield* followedWith(store);
        yield* followed.heard(DESKTOP, [runs(id, "1.0", [])]);
        const [folder] = yield* followed.ready;
        // The desktop is away: only the store says so, about the version installed.
        store.put(
          own,
          { manifest_version: 3, name: "T", version: "1.0" },
          { withdrawn: "malware" },
        );
        yield* TestClock.adjust("1 hour");
        assert.deepStrictEqual(yield* followed.ready, []);
        assert.isFalse(yield* fs.exists(folder ?? ""));
        store.put(own, { manifest_version: 3, name: "T", version: "1.0" });
        yield* TestClock.adjust("1 hour");
        assert.deepStrictEqual(yield* versionsIn(yield* followed.ready), ["1.0"]);
        assert.deepStrictEqual(store.downloads(), [id, id]);
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "starts with what it has when the store is slow, and takes the store's at the next start",
    () =>
      Effect.gen(function* () {
        const store = makeFakeStore();
        const own = pair("rsa");
        const id = store.put(own, { manifest_version: 3, name: "T", version: "1.0" });
        const followed = yield* followedWith(store);
        yield* followed.heard(DESKTOP, [runs(id, "1.0", [])]);
        assert.deepStrictEqual(yield* versionsIn(yield* followed.ready), ["1.0"]);
        store.put(own, { manifest_version: 3, name: "T", version: "1.1" });
        store.reachable("slow");
        yield* TestClock.adjust("1 hour");
        const starting = yield* followed.ready.pipe(Effect.forkChild({ startImmediately: true }));
        yield* until(() => store.asks() === 2);
        yield* TestClock.adjust("10 seconds");
        assert.deepStrictEqual(yield* versionsIn(yield* Fiber.join(starting)), ["1.0"]);
        // The answer, then the package, each 20 seconds late, while the browser runs.
        yield* TestClock.adjust("10 seconds");
        yield* until(() => store.downloads().length === 2);
        yield* TestClock.adjust("20 seconds");
        store.reachable("answers");
        assert.deepStrictEqual(yield* versionsIn(yield* followed.ready), ["1.1"]);
        assert.strictEqual(store.asks(), 2);
      }).pipe(Effect.provide(layer)),
  );
});
