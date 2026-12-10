// SPDX-License-Identifier: AGPL-3.0-or-later
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import type { BrowserExtensionSites } from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import {
  ALL_SITES,
  manifestReaches,
  narrowedManifest,
  narrowestSites,
  placeWithSites,
  siteOfUrl,
  withPrelude,
} from "./siteAccess.ts";

const MANIFEST = {
  manifest_version: 3,
  name: "Notes",
  version: "1.0",
  key: "MIIBIjAN",
  permissions: ["storage", "scripting"],
  host_permissions: ["<all_urls>"],
  optional_host_permissions: ["https://*/*"],
  content_scripts: [
    { matches: ["*://a.test/*", "*://b.test/*"], js: ["notes.js"], run_at: "document_end" },
    { matches: ["*://b.test/only/*"], js: ["b.js"] },
  ],
  web_accessible_resources: [{ resources: ["x.png"], matches: ["<all_urls>"] }],
  declarative_net_request: { rule_resources: [{ id: "r", enabled: true, path: "r.json" }] },
};

const specific = (...sites: ReadonlyArray<string>): BrowserExtensionSites => ({
  access: { _tag: "specific", sites },
  blocked: [],
});

it("narrows the host permissions and content scripts to the person's sites, and keeps every other key", () => {
  const narrowed = narrowedManifest(MANIFEST, specific("*://a.test/*"));
  assert.deepStrictEqual(narrowed, {
    ...MANIFEST,
    host_permissions: ["*://a.test/*"],
    // A script left with no site is taken out: Chromium refuses one with no `matches`.
    content_scripts: [{ matches: ["*://a.test/*"], js: ["notes.js"], run_at: "document_end" }],
  });
});

it("narrows to no site at all while the person's list is empty", () => {
  const narrowed = narrowedManifest(MANIFEST, specific());
  assert.deepStrictEqual(narrowed["host_permissions"], []);
  assert.deepStrictEqual(narrowed["content_scripts"], []);
  assert.strictEqual(narrowed["key"], MANIFEST.key);
});

it("asks for no site beyond what the extension asked for, however wide the person's", () => {
  const narrowed = narrowedManifest(
    { ...MANIFEST, host_permissions: ["https://docs.a.test/*"] },
    specific("*://*.a.test/*", "*://c.test/*"),
  );
  assert.deepStrictEqual(narrowed["host_permissions"], ["https://docs.a.test/*"]);
});

it("narrows the sites MV2's permissions name, and leaves its APIs", () => {
  const narrowed = narrowedManifest(
    { manifest_version: 2, permissions: ["tabs", "http://*/*", "https://b.test/*"] },
    specific("*://a.test/*"),
  );
  assert.deepStrictEqual(narrowed["permissions"], ["tabs", "http://a.test/*"]);
});

it("takes a blocked site out of the scripts that run there, and the host permissions it holds whole", () => {
  const narrowed = narrowedManifest(
    { ...MANIFEST, host_permissions: ["<all_urls>", "https://b.test/*"] },
    { access: { _tag: "all" }, blocked: ["*://b.test/*"] },
  );
  // `<all_urls>` cannot leave one site out, so it stays as it is.
  assert.deepStrictEqual(narrowed["host_permissions"], ["<all_urls>"]);
  // A script's site the blocked one holds whole goes, and a script left with none with it.
  assert.deepStrictEqual(narrowed["content_scripts"], [
    { matches: ["*://a.test/*"], js: ["notes.js"], run_at: "document_end" },
  ]);
});

it("keeps a script's own exclusions beside the blocked sites", () => {
  const narrowed = narrowedManifest(
    {
      content_scripts: [
        { matches: ["<all_urls>"], exclude_matches: ["*://c.test/*"], js: ["x.js"] },
      ],
    },
    { access: { _tag: "all" }, blocked: ["*://b.test/*", "*://c.test/*"] },
  );
  assert.deepStrictEqual(narrowed["content_scripts"], [
    { matches: ["<all_urls>"], exclude_matches: ["*://c.test/*", "*://b.test/*"], js: ["x.js"] },
  ]);
});

it("reads whether a manifest, as loaded, reaches a page", () => {
  const loaded = {
    manifest_version: 3,
    name: "Notes",
    version: "1",
    host_permissions: ["*://a.test/*"],
    content_scripts: [{ matches: ["<all_urls>"], exclude_matches: ["*://c.test/*"] }],
  };
  assert.isTrue(manifestReaches(loaded, "https://a.test/x"));
  assert.isTrue(manifestReaches(loaded, "https://b.test/x"));
  assert.isFalse(manifestReaches(loaded, "https://c.test/x"));
  assert.isFalse(manifestReaches({ ...loaded, content_scripts: [] }, "https://b.test/x"));
});

it("names a page's site by its scheme and host, its port kept", () => {
  assert.strictEqual(siteOfUrl("https://Mail.Example.com/inbox?x=1"), "https://mail.example.com/*");
  assert.strictEqual(siteOfUrl("http://localhost:3000/"), "http://localhost:3000/*");
  assert.isNull(siteOfUrl("chrome-extension://abc/page.html"));
  assert.isNull(siteOfUrl("file:///home/a.html"));
});

it("lets an extension the server runs reach no more than every desktop that runs it lets", () => {
  assert.deepStrictEqual(narrowestSites([]), ALL_SITES);
  assert.deepStrictEqual(
    narrowestSites([
      { access: { _tag: "all" }, blocked: ["*://bank.test/*"] },
      { access: { _tag: "specific", sites: ["*://*.a.test/*", "*://b.test/*"] }, blocked: [] },
      {
        access: { _tag: "specific", sites: ["https://docs.a.test/*", "*://c.test/*"] },
        blocked: [],
      },
    ]),
    {
      access: { _tag: "specific", sites: ["https://docs.a.test/*"] },
      blocked: ["*://bank.test/*"],
    },
  );
});

it.effect(
  "places a narrowed copy that keeps the extension's files and key, and the folder itself when nothing narrows",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "j3-sites-test-" });
      const source = path.join(root, "source");
      yield* fs.makeDirectory(path.join(source, "_metadata"), { recursive: true });
      yield* fs.writeFileString(path.join(source, "manifest.json"), JSON.stringify(MANIFEST));
      yield* fs.writeFileString(path.join(source, "notes.js"), "// notes");
      yield* fs.writeFileString(path.join(source, "_metadata", "verified_contents.json"), "{}");
      const target = path.join(root, "copies", "id");

      const all = yield* placeWithSites({ source, target, sites: ALL_SITES, fresh: false });
      assert.strictEqual(all, source);
      assert.isFalse(yield* fs.exists(target));

      const placed = yield* placeWithSites({
        source,
        target,
        sites: specific("*://a.test/*"),
        fresh: false,
      });
      assert.strictEqual(placed, target);
      assert.strictEqual(yield* fs.readFileString(path.join(target, "notes.js")), "// notes");
      assert.isFalse(yield* fs.exists(path.join(target, "_metadata")));
      const written: unknown = JSON.parse(
        yield* fs.readFileString(path.join(target, "manifest.json")),
      );
      assert.deepStrictEqual(written, narrowedManifest(MANIFEST, specific("*://a.test/*")));

      // The extension updates: its copy is made again from the new manifest.
      yield* fs.writeFileString(
        path.join(source, "manifest.json"),
        JSON.stringify({ ...MANIFEST, version: "2.0" }),
      );
      yield* placeWithSites({ source, target, sites: specific("*://a.test/*"), fresh: false });
      const updated: unknown = JSON.parse(
        yield* fs.readFileString(path.join(target, "manifest.json")),
      );
      assert.deepInclude(updated, { version: "2.0", host_permissions: ["*://a.test/*"] });

      // Back on every site, the copy goes.
      assert.strictEqual(
        yield* placeWithSites({ source, target, sites: ALL_SITES, fresh: false }),
        source,
      );
      assert.isFalse(yield* fs.exists(target));
      // The original is as it was, but for the update the test made.
      assert.isTrue(yield* fs.exists(path.join(source, "_metadata", "verified_contents.json")));

      // A prelude makes a copy even on every site, written beside the extension's files and run
      // first in its own world; a new prelude makes the copy again.
      const prelude = { file: "prelude.js", text: "// first" };
      assert.strictEqual(
        yield* placeWithSites({ source, target, sites: ALL_SITES, fresh: false, prelude }),
        target,
      );
      assert.strictEqual(yield* fs.readFileString(path.join(target, "prelude.js")), "// first");
      const preluded: unknown = JSON.parse(
        yield* fs.readFileString(path.join(target, "manifest.json")),
      );
      assert.deepStrictEqual(preluded, withPrelude({ ...MANIFEST, version: "2.0" }, "prelude.js"));
      yield* placeWithSites({
        source,
        target,
        sites: ALL_SITES,
        fresh: false,
        prelude: { ...prelude, text: "// first, again" },
      });
      assert.strictEqual(
        yield* fs.readFileString(path.join(target, "prelude.js")),
        "// first, again",
      );
      // A file of the extension's own by that name stays its own, and nothing runs before it.
      yield* fs.writeFileString(path.join(source, "prelude.js"), "// the extension's");
      assert.strictEqual(
        yield* placeWithSites({ source, target, sites: ALL_SITES, fresh: false, prelude }),
        source,
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it("runs a prelude first in each content script of the extension's own world, and in no other", () => {
  const manifest = {
    ...MANIFEST,
    content_scripts: [
      { matches: ["*://a.test/*"], js: ["notes.js"] },
      { matches: ["*://a.test/*"], js: ["page.js"], world: "MAIN" },
      { matches: ["*://a.test/*"], css: ["notes.css"] },
    ],
  };
  assert.deepStrictEqual(withPrelude(manifest, "prelude.js").content_scripts, [
    { matches: ["*://a.test/*"], js: ["prelude.js", "notes.js"] },
    { matches: ["*://a.test/*"], js: ["page.js"], world: "MAIN" },
    { matches: ["*://a.test/*"], css: ["notes.css"] },
  ]);
});
