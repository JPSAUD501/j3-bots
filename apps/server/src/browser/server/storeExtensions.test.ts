// SPDX-License-Identifier: AGPL-3.0-or-later
import * as NodeServices from "@effect/platform-node/NodeServices";
import { ALL_SITES, ExtensionManifestJson } from "@j3-bots/browser/extensions";
import { type FakeStore, makeFakeStore, pair } from "@j3-bots/browser/testing";
import { BrowserExtensionId, type BrowserHeldExtension, DeviceId } from "@j3-bots/contracts";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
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
const LAPTOP = DeviceId.make("laptop-1");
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
): BrowserHeldExtension => ({ id, version, permissions, hosts: [], runs: true, sites: ALL_SITES });

describe("the extensions from the store the server's browser follows", () => {
  it.effect("reads a bot's card of an extension from the package the store gives", () =>
    Effect.gen(function* () {
      const store = makeFakeStore();
      const id = store.put(pair("rsa"), {
        manifest_version: 3,
        name: "Reading Ruler",
        description: "A bar that follows your line.",
        version: "2.4.1",
        permissions: ["storage", "identity"],
        host_permissions: ["https://news.example/*"],
      });
      const followed = yield* followedWith(store);
      assert.deepStrictEqual(yield* followed.cardToAdd(id), {
        id,
        version: "2.4.1",
        icon: null,
        texts: [
          { language: "en", name: "Reading Ruler", description: "A bar that follows your line." },
          {
            language: "pt-BR",
            name: "Reading Ruler",
            description: "A bar that follows your line.",
          },
        ],
        permissions: ["storage", "identity"],
        hosts: ["https://news.example/*"],
        missing: ["identity"],
        onServer: ["identity"],
      });
      // One the store does not hold.
      const unknown = BrowserExtensionId.make("a".repeat(32));
      assert.strictEqual(yield* Effect.flip(followed.cardToAdd(unknown)), "unknown");
      // Only one it keeps gives a card to remove it, never the store's.
      assert.isTrue(Option.isNone(yield* followed.keptCard(id)));
      yield* followed.heard(DESKTOP, [
        { ...runs(id, "2.4.1", ["storage", "identity"]), hosts: ["https://news.example/*"] },
      ]);
      yield* followed.ready;
      const asked = store.asks();
      const kept = yield* followed.keptCard(id);
      assert.strictEqual(Option.getOrThrow(kept).version, "2.4.1");
      assert.strictEqual(store.asks(), asked);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("follows one a desktop has but does not run, without running it", () =>
    Effect.gen(function* () {
      const store = makeFakeStore();
      const id = store.put(pair("rsa"), { manifest_version: 3, name: "T", version: "1.0" });
      const followed = yield* followedWith(store);
      yield* followed.heard(DESKTOP, [{ ...runs(id, "1.0", []), runs: false }]);
      // A bot may still ask to remove it.
      assert.isTrue(yield* followed.follows(id));
      assert.deepStrictEqual(yield* followed.ready, []);
      assert.deepStrictEqual(store.downloads(), []);
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "drops for every desktop an add one refused, or one the store has not given for a week",
    () =>
      Effect.gen(function* () {
        const store = makeFakeStore();
        const followed = yield* followedWith(store);
        const asksMore = BrowserExtensionId.make("a".repeat(32));
        const slow = BrowserExtensionId.make("b".repeat(32));
        yield* followed.heard(DESKTOP, []);
        yield* followed.heard(LAPTOP, []);
        for (const id of [asksMore, slow])
          yield* followed.decide({ _tag: "add", extension: runs(id, "1.0", []) });
        assert.strictEqual(yield* followed.mostWaiting, 2);
        const given = yield* followed.changesFor(DESKTOP);
        assert.deepStrictEqual(
          yield* followed.changed(DESKTOP, given, { retry: [slow], refused: [asksMore] }),
          [{ id: asksMore, reason: "asks-more" }],
        );
        assert.deepStrictEqual(
          (yield* followed.changesFor(LAPTOP)).add.map((each) => each.id),
          [slow],
        );
        // Tried again within the week, then once the week is over.
        yield* TestClock.adjust("6 days");
        assert.deepStrictEqual(
          yield* followed.changed(DESKTOP, given, { retry: [slow], refused: [] }),
          [],
        );
        yield* TestClock.adjust("1 day");
        assert.deepStrictEqual(
          yield* followed.changed(DESKTOP, given, { retry: [slow], refused: [] }),
          [{ id: slow, reason: "unreachable" }],
        );
        for (const device of [DESKTOP, LAPTOP])
          assert.deepStrictEqual(yield* followed.changesFor(device), { add: [], remove: [] });
        assert.strictEqual(yield* followed.mostWaiting, 0);
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "stops following an extension the person said to remove until the desktop has removed it",
    () =>
      Effect.gen(function* () {
        const store = makeFakeStore();
        const id = store.put(pair("rsa"), { manifest_version: 3, name: "T", version: "1.0" });
        const followed = yield* followedWith(store);
        const extension = runs(id, "1.0", []);
        yield* followed.heard(DESKTOP, [extension]);
        yield* followed.decide({ _tag: "remove", id });
        assert.isFalse(yield* followed.follows(id));
        assert.deepStrictEqual(yield* followed.changesFor(DESKTOP), { add: [], remove: [id] });
        // Still running it as it tells again, before it has done the change.
        yield* followed.heard(DESKTOP, [extension]);
        assert.isFalse(yield* followed.follows(id));
        yield* followed.changed(DESKTOP, { add: [], remove: [id] }, { retry: [], refused: [] });
        assert.deepStrictEqual(yield* followed.changesFor(DESKTOP), { add: [], remove: [] });
        // Added again on the desktop by the person, later.
        yield* followed.heard(DESKTOP, [extension]);
        assert.isTrue(yield* followed.follows(id));
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "runs an extension on no site beyond what every desktop that runs it lets it reach",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const store = makeFakeStore();
        const id = store.put(pair("rsa"), {
          manifest_version: 3,
          name: "Notes",
          version: "1.0",
          host_permissions: ["<all_urls>"],
          content_scripts: [{ matches: ["<all_urls>"], js: ["notes.js"] }],
        });
        const followed = yield* followedWith(store);
        const extension = { ...runs(id, "1.0", []), hosts: ["<all_urls>"] };
        yield* followed.heard(DESKTOP, [
          {
            ...extension,
            sites: { access: { _tag: "specific", sites: ["*://*.a.test/*"] }, blocked: [] },
          },
        ]);
        yield* followed.heard(LAPTOP, [
          {
            ...extension,
            sites: {
              access: { _tag: "specific", sites: ["*://docs.a.test/*", "*://b.test/*"] },
              blocked: ["*://bank.test/*"],
            },
          },
        ]);
        const [folder] = yield* followed.ready;
        assert.isDefined(folder);
        const manifest = yield* decodeManifest(
          yield* fs.readFileString(path.join(folder, "manifest.json")),
        );
        assert.deepStrictEqual(manifest.host_permissions, ["*://docs.a.test/*"]);
        assert.deepStrictEqual(manifest.content_scripts, [{ matches: ["*://docs.a.test/*"] }]);
        // Its key is kept, so it is the same extension.
        assert.isDefined(manifest.key);
        // A desktop that lets it everywhere again leaves it as the other one lets it.
        yield* followed.heard(DESKTOP, [extension]);
        const [again] = yield* followed.ready;
        assert.isDefined(again);
        const now = yield* decodeManifest(
          yield* fs.readFileString(path.join(again, "manifest.json")),
        );
        assert.deepStrictEqual(now.host_permissions, ["*://docs.a.test/*", "*://b.test/*"]);
        // None narrowing it, the browser runs the extension's own folder.
        yield* followed.heard(LAPTOP, [extension]);
        const [own] = yield* followed.ready;
        assert.isDefined(own);
        assert.deepStrictEqual(
          (yield* decodeManifest(yield* fs.readFileString(path.join(own, "manifest.json"))))
            .host_permissions,
          ["<all_urls>"],
        );
      }).pipe(Effect.provide(layer)),
  );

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
