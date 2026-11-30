// SPDX-License-Identifier: AGPL-3.0-or-later
import * as NodeServices from "@effect/platform-node/NodeServices";
import { ExtensionManifestJson } from "@j3-bots/browser/extensions";
import { type FakeStore, type KeyPair, makeFakeStore, pair } from "@j3-bots/browser/testing";
import { BrowserExtensionId } from "@j3-bots/contracts";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import { makeStoreExtensions, type StoreKept, storeExtensionOf } from "./extensionStore.ts";

const ID = "eimadpbcbfnmbkopoojfekhnkhdbieeh";

it("reads an extension's id from what the person pastes: the id, or its page in the store", () => {
  for (const given of [
    ID,
    `  ${ID}\n`,
    `https://chromewebstore.google.com/detail/dark-reader/${ID}`,
    `https://chromewebstore.google.com/detail/${ID}?hl=pt-BR`,
    `https://chromewebstore.google.com/detail/dark-reader/${ID}/reviews`,
    `https://chrome.google.com/webstore/detail/dark-reader/${ID}`,
  ])
    assert.strictEqual(storeExtensionOf(given), ID, given);
});

it("takes no id from a page that is not the store's, or from an address that only holds one", () => {
  for (const given of [
    `http://chromewebstore.google.com/detail/dark-reader/${ID}`,
    `https://chromewebstore.google.com.example.test/detail/${ID}`,
    `https://example.test/detail/${ID}`,
    `https://chrome.google.com/detail/${ID}`,
    `https://chromewebstore.google.com/search/${ID}`,
    `https://chromewebstore.google.com/detail/${ID.toUpperCase()}`,
    "dark reader",
  ])
    assert.isNull(storeExtensionOf(given), given);
});

// The person's extensions from the store, as the desktop keeps them, from a
// store of the test's own: the browser's side is a log of what it was told.

const ASKER = { userAgent: "test", chromiumVersion: "152.0.7977.169" };
const decodeManifest = Schema.decodeUnknownEffect(ExtensionManifestJson);

interface World {
  readonly fake: FakeStore;
  readonly root: string;
  kept: ReadonlyArray<StoreKept>;
  readonly off: Set<BrowserExtensionId>;
  readonly told: Array<string>;
}

const worldOf = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const world: World = {
    fake: makeFakeStore(),
    root: yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-store-" }),
    kept: [],
    off: new Set(),
    told: [],
  };
  return world;
});

/** The desktop's store extensions over `world`, as the browser makes them as it starts. */
const startIn = (world: World) =>
  makeStoreExtensions({
    root: world.root,
    asker: ASKER,
    publisher: world.fake.publisher,
    kept: {
      get: () => world.kept,
      set: (next) => {
        world.kept = next;
      },
    },
    isOn: (id) => !world.off.has(id),
    placed: (id) => Effect.sync(() => world.told.push(`placed ${id}`)),
    stop: (id) => world.told.push(`stop ${id}`),
  });

const fromFake = (world: World) => Effect.provideService(HttpClient.HttpClient, world.fake.client);

/** Adds the extension `own` signs at `version`, as the person's yes to its review does. */
const added = (
  world: World,
  store: Effect.Success<ReturnType<typeof startIn>>,
  own: KeyPair,
  manifest: Record<string, unknown> & { readonly version: string },
) =>
  Effect.gen(function* () {
    const id = world.fake.put(own, { manifest_version: 3, name: "T", ...manifest });
    const fetched = yield* store.fetch(id).pipe(fromFake(world));
    assert.isTrue(yield* store.adopt(fetched));
    return id;
  });

const versionIn = (folder: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    return (yield* fs
      .readFileString(path.join(folder, "manifest.json"))
      .pipe(Effect.flatMap(decodeManifest))).version;
  });

const firstSent = (store: Effect.Success<ReturnType<typeof startIn>>) =>
  Stream.runHead(store.running).pipe(Effect.map(Option.getOrThrow));

it.effect("tells the server first of the extensions installed and on, as the browser starts", () =>
  Effect.gen(function* () {
    const world = yield* worldOf;
    const before = yield* startIn(world);
    const on = yield* added(world, before, pair("rsa"), {
      version: "1.0",
      permissions: ["storage"],
    });
    const off = yield* added(world, before, pair("rsa"), { version: "2.0" });
    world.off.add(off);
    const store = yield* startIn(world);
    assert.deepStrictEqual(yield* firstSent(store), [
      { id: on, version: "1.0", permissions: ["storage"], hosts: [] },
    ]);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect(
  "stops one Google withdraws, current or not, and runs it again once Google lifts that",
  () =>
    Effect.gen(function* () {
      const world = yield* worldOf;
      const store = yield* startIn(world);
      const own = pair("rsa");
      const id = yield* added(world, store, own, { version: "1.0" });
      world.fake.put(
        own,
        { manifest_version: 3, name: "T", version: "1.0" },
        { withdrawn: "malware" },
      );
      yield* store.check.pipe(fromFake(world));
      assert.deepStrictEqual(world.told, [`stop ${id}`]);
      assert.isFalse(store.mayRun(id));
      assert.deepStrictEqual(world.kept, [{ id, withdrawn: "malware" }]);
      assert.deepStrictEqual(yield* firstSent(store), []);
      // It stays withdrawn through a restart, and is never downloaded again.
      const again = yield* startIn(world);
      assert.isFalse(again.mayRun(id));
      world.fake.put(own, { manifest_version: 3, name: "T", version: "1.0" });
      yield* again.check.pipe(fromFake(world));
      assert.deepStrictEqual(world.told, [`stop ${id}`, `placed ${id}`]);
      assert.isTrue(again.mayRun(id));
      assert.strictEqual((yield* firstSent(again)).length, 1);
      assert.deepStrictEqual(world.fake.downloads(), [id]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect(
  "puts in place an update that asks for nothing new, and holds one that asks for more",
  () =>
    Effect.gen(function* () {
      const world = yield* worldOf;
      const store = yield* startIn(world);
      const own = pair("rsa");
      const id = yield* added(world, store, own, { version: "1.0", permissions: ["storage"] });
      world.fake.put(own, {
        manifest_version: 3,
        name: "T",
        version: "1.1",
        permissions: ["storage"],
      });
      yield* store.check.pipe(fromFake(world));
      assert.strictEqual(yield* versionIn(store.folderOf(id)), "1.1");
      assert.deepStrictEqual(world.told, [`stop ${id}`, `placed ${id}`]);
      assert.strictEqual((yield* firstSent(store))[0]?.version, "1.1");
      world.fake.put(own, {
        manifest_version: 3,
        name: "T",
        version: "1.2",
        permissions: ["storage", "tabs"],
      });
      yield* store.check.pipe(fromFake(world));
      // Asked again, the one waiting is not fetched again.
      yield* store.check.pipe(fromFake(world));
      assert.strictEqual(yield* versionIn(store.folderOf(id)), "1.1");
      assert.strictEqual(store.updateOf(id)?.next.version, "1.2");
      assert.deepStrictEqual(world.fake.downloads(), [id, id, id]);
      yield* store.applyUpdate(id);
      assert.strictEqual(yield* versionIn(store.folderOf(id)), "1.2");
      assert.isNull(store.updateOf(id));
      assert.deepStrictEqual((yield* firstSent(store))[0]?.permissions, ["storage", "tabs"]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect(
  "puts back the version an update had moved aside, and clears what was being unpacked",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const world = yield* worldOf;
      const id = BrowserExtensionId.make("abcdefghijklmnopabcdefghijklmnop");
      const old = path.join(world.root, `${id}.old`);
      yield* fs.makeDirectory(old, { recursive: true });
      yield* fs.writeFileString(
        path.join(old, "manifest.json"),
        '{"manifest_version":3,"name":"T","version":"1.0"}',
      );
      yield* fs.makeDirectory(path.join(world.root, ".staging", `${id}-x`, id), {
        recursive: true,
      });
      world.kept = [{ id, withdrawn: null }];
      const store = yield* startIn(world);
      assert.strictEqual(yield* versionIn(store.folderOf(id)), "1.0");
      assert.deepStrictEqual((yield* fs.readDirectory(world.root)).toSorted(), [id]);
      assert.strictEqual((yield* firstSent(store))[0]?.version, "1.0");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("unpacks two asks for the same extension apart", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const world = yield* worldOf;
    const store = yield* startIn(world);
    const id = world.fake.put(pair("rsa"), { manifest_version: 3, name: "T", version: "1.0" });
    const [first, second] = yield* Effect.all([store.fetch(id), store.fetch(id)], {
      concurrency: 2,
    }).pipe(fromFake(world));
    assert.notStrictEqual(first.folder, second.folder);
    yield* store.discard(first);
    assert.isTrue(yield* store.adopt(second));
    assert.isFalse(yield* fs.exists(first.folder));
    assert.strictEqual(yield* versionIn(store.folderOf(id)), "1.0");
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
