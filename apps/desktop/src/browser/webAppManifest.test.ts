// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { appIdOf, hexOfColor, icoOf, installableOf } from "./webAppManifest.ts";

/** What `Page.getAppManifest` answers for a page of `origin`, as Electron 44 gave it, changed by `manifest`. */
const answer = (origin: string, manifest: Record<string, unknown> = {}, critical = 0) => ({
  url: `${origin}/m.webmanifest`,
  errors: critical === 0 ? [] : [{ message: "bad", critical, line: 1, column: 1 }],
  manifest: {
    display: "kStandalone",
    icons: [{ sizes: "192x192", type: "image/png", url: `${origin}/i.png` }],
    id: `${origin}/?src=pwa`,
    name: "Probe App",
    scope: `${origin}/`,
    startUrl: `${origin}/?src=pwa`,
    themeColor: "rgba(51,102,153,1)",
    ...manifest,
  },
  parsed: { scope: `${origin}/` },
});

const SITE = "https://app.example";

describe("a page installable as an app", () => {
  it("is one with a manifest that names it, an icon large enough and its start in its scope", () => {
    const found = installableOf(`${SITE}/inbox`, answer(SITE));
    assert.deepStrictEqual(found, {
      id: appIdOf(`${SITE}/?src=pwa`),
      name: "Probe App",
      start: `${SITE}/?src=pwa`,
      scope: `${SITE}/`,
      color: "#336699",
      icons: [`${SITE}/i.png`],
    });
  });

  it("takes the short name where the manifest gives no other", () => {
    assert.strictEqual(
      installableOf(SITE, answer(SITE, { name: "", shortName: "Probe" }))?.name,
      "Probe",
    );
  });

  it("is the same app whatever page of it is installed, by its manifest's id", () => {
    assert.strictEqual(
      installableOf(`${SITE}/a`, answer(SITE))?.id,
      installableOf(`${SITE}/b/c`, answer(SITE))?.id,
    );
  });

  it("puts an icon for any size first, then the largest", () => {
    const icons = [
      { sizes: "144x144", url: `${SITE}/small.png` },
      { sizes: "512x512", url: `${SITE}/large.png` },
      { sizes: "any", type: "image/svg+xml", url: `${SITE}/any.svg` },
      { sizes: "48x48", url: `${SITE}/tiny.png` },
    ];
    assert.deepStrictEqual(installableOf(SITE, answer(SITE, { icons }))?.icons, [
      `${SITE}/any.svg`,
      `${SITE}/large.png`,
      `${SITE}/small.png`,
    ]);
  });

  it("is none on a page that is not of a secure origin, but the computer's own", () => {
    const plain = "http://app.example";
    assert.strictEqual(installableOf(plain, answer(plain)), null);
    const local = "http://localhost:4100";
    assert.notStrictEqual(installableOf(local, answer(local)), null);
  });

  it("is none without a name, an icon large enough, or a start in its scope", () => {
    assert.strictEqual(installableOf(SITE, answer(SITE, { name: " ", shortName: "" })), null);
    assert.strictEqual(
      installableOf(SITE, answer(SITE, { icons: [{ sizes: "96x96", url: `${SITE}/i.png` }] })),
      null,
    );
    assert.strictEqual(installableOf(SITE, answer(SITE, { scope: `${SITE}/app/` })), null);
    assert.strictEqual(
      installableOf(SITE, answer(SITE, { startUrl: "https://other.example/" })),
      null,
    );
  });

  it("is none for a page with no manifest, or one Chromium found a critical error in", () => {
    assert.strictEqual(installableOf(SITE, { url: "", errors: [] }), null);
    assert.strictEqual(installableOf(SITE, answer(SITE, {}, 1)), null);
    assert.strictEqual(installableOf(SITE, "nothing"), null);
  });
});

describe("an app's theme color", () => {
  it("is Chromium's color as #rrggbb, its alpha left out", () => {
    assert.strictEqual(hexOfColor("rgba(51,102,153,1)"), "#336699");
    assert.strictEqual(hexOfColor("rgb(0, 0, 0)"), "#000000");
    assert.strictEqual(hexOfColor("red"), null);
    assert.strictEqual(hexOfColor("rgb(300,0,0)"), null);
  });
});

describe("an app's icon for Windows", () => {
  it("is an ICO holding the PNG, its side written as 0 at 256", () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    const ico = icoOf(png, 256);
    const view = new DataView(ico.buffer);
    assert.deepStrictEqual(
      [view.getUint16(0, true), view.getUint16(2, true), view.getUint16(4, true)],
      [0, 1, 1],
    );
    assert.deepStrictEqual([ico[6], ico[7]], [0, 0]);
    assert.strictEqual(view.getUint32(14, true), png.length);
    assert.strictEqual(view.getUint32(18, true), 22);
    assert.deepStrictEqual([...ico.subarray(22)], [...png]);
  });
});
