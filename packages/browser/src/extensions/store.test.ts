// SPDX-License-Identifier: AGPL-3.0-or-later
import * as NodeServices from "@effect/platform-node/NodeServices";
import { BrowserExtensionId } from "@j3-bots/contracts";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as TestClock from "effect/testing/TestClock";
import { CHROME_WEB_STORE_PUBLISHER } from "./crx.ts";
import { ExtensionManifestJson, extensionIdOf } from "./manifest.ts";
import { askStore, downloadFromStore, fetchFromStore, storeExtensionOf } from "./store.ts";
import { pair } from "../testing/crx.ts";
import { type FakeStore, makeFakeStore } from "../testing/store.ts";

// The update service's answers as it gave them on 2026-11-29, cut to what
// J3 reads: uBO Lite asked from 0.0.0.0, uBO Lite current, an extension
// Google withdrew as malware, and an id the store does not know.

const UBOL = BrowserExtensionId.make("ddkjiahejlhfcafbddmgiahcphecmpfh");
const WITHDRAWN = BrowserExtensionId.make("klbibkeccnjlkjkiokjodocebajanakg");
const UNKNOWN = BrowserExtensionId.make("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
const ASKER = { userAgent: "test", chromiumVersion: "152.0.7977.169" };

const ANSWER = `)]}'
{"response":{"server":"prod","protocol":"3.1","daystart":{"elapsed_seconds":52868,"elapsed_days":7272},"app":[
{"appid":"ddkjiahejlhfcafbddmgiahcphecmpfh","cohort":"1::","status":"ok","cohortname":"","updatecheck":{"_esbAllowlist":"true","status":"ok","urls":{"url":[{"codebase":"https://clients2.googleusercontent.com/crx/blobs/AbC/"}]},"manifest":{"version":"2026.1124.1811","packages":{"package":[{"hash_sha256":"5a6592fe33d59d1ffa2ef2e52ba5b40fdc7369f1b2df73be19aefaaa1ae01508","size":9173547,"name":"DDKJIAHEJLHFCAFBDDMGIAHCPHECMPFH_2026_1124_1811_0.crx","fp":"1.5a65","required":true}]}}}},
{"appid":"klbibkeccnjlkjkiokjodocebajanakg","cohort":"1::","status":"ok","cohortname":"","updatecheck":{"_malware":"true","_esbAllowlist":"false","status":"noupdate"}},
{"appid":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","status":"error-unknownApplication"}]}}`;

const answering = (body: string | Uint8Array<ArrayBuffer>) =>
  HttpClient.make((request) =>
    Effect.succeed(HttpClientResponse.fromWeb(request, new Response(body, { status: 200 }))),
  );

it.effect("reads what the store says of each extension, and which ones Google withdrew", () =>
  Effect.gen(function* () {
    const answers = yield* askStore(
      [
        { id: UBOL, version: null },
        { id: WITHDRAWN, version: "7.1.8" },
        { id: UNKNOWN, version: "1.0" },
      ],
      ASKER,
    ).pipe(Effect.provideService(HttpClient.HttpClient, answering(ANSWER)));
    assert.deepStrictEqual(answers.get(UBOL), {
      _tag: "available",
      version: "2026.1124.1811",
      url: "https://clients2.googleusercontent.com/crx/blobs/AbC/DDKJIAHEJLHFCAFBDDMGIAHCPHECMPFH_2026_1124_1811_0.crx",
      size: 9173547,
      sha256: "5a6592fe33d59d1ffa2ef2e52ba5b40fdc7369f1b2df73be19aefaaa1ae01508",
      withdrawn: null,
    });
    assert.deepStrictEqual(answers.get(WITHDRAWN), { _tag: "current", withdrawn: "malware" });
    assert.deepStrictEqual(answers.get(UNKNOWN), { _tag: "unknown" });
  }),
);

it.effect("refuses a package that is not the size and SHA-256 the store named", () =>
  Effect.gen(function* () {
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const named = {
      _tag: "available",
      version: "1",
      url: "https://example.test/x.crx",
      withdrawn: null,
    } as const;
    const download = (size: number, sha256: string) =>
      Effect.flip(
        downloadFromStore(
          UBOL,
          { ...named, size, sha256 },
          { asker: ASKER, publisher: CHROME_WEB_STORE_PUBLISHER },
        ),
      ).pipe(Effect.provideService(HttpClient.HttpClient, answering(bytes)));
    assert.strictEqual((yield* download(3, "")).reason, "package");
    assert.strictEqual((yield* download(5, "")).reason, "package");
    const wrongHash = yield* download(4, "00".repeat(32));
    assert.strictEqual(wrongHash.detail, "Its SHA-256 is not the one the store said.");
  }),
);

// The whole way from the store to a folder, from a store of the test's own.

/** Fetches `id` from `store` into a folder of the test's, past `version`. */
const fetchWith = (store: FakeStore, id: BrowserExtensionId, version: string | null = null) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const folder = yield* fs.makeTempDirectoryScoped({ prefix: "j3-store-test-" });
    const into = path.join(folder, id);
    const got = yield* fetchFromStore(id, {
      version,
      into,
      asker: ASKER,
      publisher: store.publisher,
    }).pipe(Effect.provideService(HttpClient.HttpClient, store.client), Effect.result);
    const left = yield* fs.readDirectory(folder);
    return { got, into, left };
  });

const reasonOf = (got: Result.Result<unknown, { readonly reason: string }>) =>
  Result.isFailure(got) ? got.failure.reason : "fetched";

const decodeManifest = Schema.decodeUnknownEffect(ExtensionManifestJson);

it.effect("installs the store's package into its folder, with its key in its manifest", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const store = makeFakeStore();
    const id = store.put(pair("rsa"), { manifest_version: 3, name: "T", version: "2.0" });
    const { got, into } = yield* fetchWith(store, id);
    assert.strictEqual(reasonOf(got), "fetched");
    const manifest = yield* fs
      .readFileString(path.join(into, "manifest.json"))
      .pipe(Effect.flatMap(decodeManifest));
    assert.strictEqual(manifest.version, "2.0");
    assert.strictEqual(
      extensionIdOf(new Uint8Array(Buffer.from(manifest.key ?? "", "base64"))),
      id,
    );
    assert.deepStrictEqual(store.downloads(), [id]);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("never downloads an extension Google withdrew, and keeps one installed as it is", () =>
  Effect.gen(function* () {
    const store = makeFakeStore();
    const id = store.put(
      pair("rsa"),
      { manifest_version: 3, name: "T", version: "2.0" },
      { withdrawn: "malware" },
    );
    assert.strictEqual(reasonOf((yield* fetchWith(store, id)).got), "withdrawn");
    const installed = (yield* fetchWith(store, id, "1.0")).got;
    assert.deepStrictEqual(Result.isSuccess(installed) ? installed.success : null, {
      _tag: "current",
      withdrawn: "malware",
    });
    assert.deepStrictEqual(store.downloads(), []);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("leaves nothing behind of a package the publisher did not sign, or not Manifest V3", () =>
  Effect.gen(function* () {
    const store = makeFakeStore();
    const unsigned = store.put(
      pair("rsa"),
      { manifest_version: 3, name: "T", version: "2.0" },
      { signed: false },
    );
    const older = store.put(pair("rsa"), { manifest_version: 2, name: "T", version: "2.0" });
    for (const id of [unsigned, older]) {
      const { got, left } = yield* fetchWith(store, id);
      assert.strictEqual(reasonOf(got), "package");
      assert.deepStrictEqual(left, []);
    }
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("takes no version older than the one installed, nor one other than the store named", () =>
  Effect.gen(function* () {
    const store = makeFakeStore();
    const older = store.put(
      pair("rsa"),
      { manifest_version: 3, name: "T", version: "1.9" },
      { always: true },
    );
    const again = store.put(
      pair("rsa"),
      { manifest_version: 3, name: "T", version: "2.0" },
      { always: true },
    );
    const misnamed = store.put(
      pair("rsa"),
      { manifest_version: 3, name: "T", version: "2.0" },
      { claims: "3.0" },
    );
    assert.strictEqual(reasonOf((yield* fetchWith(store, older, "2.0")).got), "package");
    assert.strictEqual(reasonOf((yield* fetchWith(store, again, "2.0")).got), "package");
    // A downgrade is refused before anything is downloaded.
    assert.deepStrictEqual(store.downloads(), []);
    const { got, left } = yield* fetchWith(store, misnamed, "1.0");
    assert.strictEqual(reasonOf(got), "package");
    assert.deepStrictEqual(left, []);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect(
  "gives up on a store that never answers, and on an answer longer than the protocol's",
  () =>
    Effect.gen(function* () {
      const store = makeFakeStore();
      const id = store.put(pair("rsa"), { manifest_version: 3, name: "T", version: "2.0" });
      store.reachable("hangs");
      const asking = yield* askStore([{ id, version: null }], ASKER).pipe(
        Effect.provideService(HttpClient.HttpClient, store.client),
        Effect.result,
        Effect.forkChild({ startImmediately: true }),
      );
      yield* TestClock.adjust("30 seconds");
      const hung = yield* Fiber.join(asking);
      assert.strictEqual(Result.isFailure(hung) ? hung.failure.reason : null, "unreachable");
      const long = yield* askStore([{ id, version: null }], ASKER).pipe(
        Effect.provideService(HttpClient.HttpClient, answering(" ".repeat(1024 * 1024 + 1))),
        Effect.result,
      );
      assert.strictEqual(
        Result.isFailure(long) ? long.failure.detail : null,
        "Its answer is longer than the protocol's.",
      );
    }),
);

const DARK_READER = "eimadpbcbfnmbkopoojfekhnkhdbieeh";

it("reads an extension's id from what the person pastes: the id, or its page in the store", () => {
  for (const given of [
    DARK_READER,
    `  ${DARK_READER}\n`,
    `https://chromewebstore.google.com/detail/dark-reader/${DARK_READER}`,
    `https://chromewebstore.google.com/detail/${DARK_READER}?hl=pt-BR`,
    `https://chromewebstore.google.com/detail/dark-reader/${DARK_READER}/reviews`,
    `https://chrome.google.com/webstore/detail/dark-reader/${DARK_READER}`,
  ])
    assert.strictEqual(storeExtensionOf(given), DARK_READER, given);
});

it("takes no id from a page that is not the store's, or from an address that only holds one", () => {
  for (const given of [
    `http://chromewebstore.google.com/detail/dark-reader/${DARK_READER}`,
    `https://chromewebstore.google.com.example.test/detail/${DARK_READER}`,
    `https://example.test/detail/${DARK_READER}`,
    `https://chrome.google.com/detail/${DARK_READER}`,
    `https://chromewebstore.google.com/search/${DARK_READER}`,
    `https://chromewebstore.google.com/detail/${DARK_READER.toUpperCase()}`,
    "dark reader",
  ])
    assert.isNull(storeExtensionOf(given), given);
});
