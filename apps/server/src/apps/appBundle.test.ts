// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { BotAppSlug } from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import { bundleApp, folderPath, type ReadFile } from "./appBundle.ts";

const slug = BotAppSlug.make("shopping");
const encoder = new TextEncoder();

const MANIFEST = JSON.stringify({
  format: 1,
  name: "Shopping list",
  icon: "shopping-basket",
  collections: { items: { fields: { name: { type: "text", required: true } } } },
});

/** A workspace of these files, under `apps/shopping/`. */
const workspace =
  (files: Record<string, string | Uint8Array>): ReadFile =>
  (path, limit) => {
    const name = path.replace(/^apps\/shopping\//, "");
    const file = files[name];
    if (file === undefined) return Effect.succeed({ _tag: "missing" });
    const bytes = typeof file === "string" ? encoder.encode(file) : file;
    return Effect.succeed(
      bytes.length > limit ? { _tag: "too-large" } : { _tag: "read", name, bytes },
    );
  };

describe("bundleApp", () => {
  it.effect("writes the folder's scripts, stylesheets and images into the document", () =>
    Effect.gen(function* () {
      const bundled = yield* bundleApp(
        slug,
        workspace({
          "app.json": MANIFEST,
          "index.html": `<html><head><link rel="stylesheet" href="style.css"></head>
<body><img src="./img/cart.png" alt="cart"><script type="module" src="app.js"></script></body></html>`,
          "style.css": `body { background: url("img/cart.png"); }`,
          "app.js": `document.body.append("</script>")`,
          "img/cart.png": new Uint8Array([137, 80, 78, 71]),
        }),
      );
      assert.strictEqual(bundled._tag, "bundled");
      if (bundled._tag !== "bundled") return;
      assert.notInclude(bundled.html, 'href="style.css"');
      assert.include(bundled.html, 'background: url("data:image/png;base64,iVBORw==")');
      assert.include(bundled.html, '<img src="data:image/png;base64,iVBORw==" alt="cart">');
      assert.include(
        bundled.html,
        '<script type="module">document.body.append("<\\/script>")</script>',
      );
      assert.deepStrictEqual(bundled.files, [
        "app.json",
        "index.html",
        "style.css",
        "img/cart.png",
        "app.js",
      ]);
    }),
  );

  it.effect("refuses a file named at a network address, saying where to put it", () =>
    Effect.gen(function* () {
      const bundled = yield* bundleApp(
        slug,
        workspace({
          "app.json": MANIFEST,
          "index.html": `<script src="https://cdn.example.com/lib.js"></script>`,
        }),
      );
      assert.strictEqual(bundled._tag, "refused");
      if (bundled._tag === "refused") assert.include(bundled.problem, "an app has no network");
    }),
  );

  it.effect("refuses a path that climbs out of the app's folder", () =>
    Effect.gen(function* () {
      const bundled = yield* bundleApp(
        slug,
        workspace({ "app.json": MANIFEST, "index.html": `<img src="../../secret.png">` }),
      );
      assert.strictEqual(bundled._tag, "refused");
    }),
  );

  it.effect("names what is wrong with the manifest", () =>
    Effect.gen(function* () {
      const bundled = yield* bundleApp(
        slug,
        workspace({
          "app.json": JSON.stringify({
            format: 1,
            name: "Trip",
            icon: "rocket-ship",
            collections: {},
          }),
          "index.html": "<p>hi</p>",
        }),
      );
      assert.strictEqual(bundled._tag, "refused");
      if (bundled._tag === "refused") assert.include(bundled.problem, "apps/shopping/app.json");
    }),
  );

  it.effect("leaves links between parts of the document and data already written in alone", () =>
    Effect.gen(function* () {
      const html = `<a href="#list">List</a><img src="data:image/gif;base64,R0lGOD">`;
      const bundled = yield* bundleApp(
        slug,
        workspace({ "app.json": MANIFEST, "index.html": html }),
      );
      assert.strictEqual(bundled._tag === "bundled" ? bundled.html : bundled.problem, html);
    }),
  );
});

describe("folderPath", () => {
  it("keeps a path inside the folder and refuses one that leaves it", () => {
    assert.strictEqual(folderPath("img/../style.css?v=2"), "style.css");
    assert.isNull(folderPath("/etc/passwd"));
    assert.isNull(folderPath("../outside.js"));
  });
});
