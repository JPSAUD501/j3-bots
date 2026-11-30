// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import { accessOf, askedBeyond, compareVersions, unpackedExtensionIdOf } from "./manifest.ts";

// The ids Electron 44.10.1 gave these two folders as it loaded them
// unpacked, on Linux: one with no key, one with this key.
const KEY =
  "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAxPrLcfyDXGws0sYAGFKaZerQTtJAkUfRowhY8WwnCU5JkTT0zoIXQREQMKqUOqYJx6P7CHkrpBft3wb+3o9h6SGsDcn9aqosiabKgKXsfb8gd5vJfy+tiqaTbddS2NlhnQiEMsdGWKMp7sy4USDRO7wXVn1hdu2v5/CfB7KX9Tt4kFWl0zkrJRJC7oCRPYzX+TloloI3/L53fiYx2x3vpSvMB5IwyCdJp17zbGjYAi9QGzn8kLBkp73j1fNUEi0Gvdmt18IagME6d7qRIaCwXDPTYyHxs0wS6N5D8cweW9LvdcxMzybWQvfaL3WL3llgvbYuIIOcKnnzBwWOWzFSkwIDAQAB";
const manifest = { manifest_version: 3, name: "Test", version: "1" };

it("names an unpacked extension as Chromium does: by its folder, or by its key", () => {
  assert.strictEqual(
    unpackedExtensionIdOf("/tmp/j3-idcheck.d6Wq/plain ext", manifest, false),
    "iojfagmephggpodbbkmcjmncfbejfmac",
  );
  assert.strictEqual(
    unpackedExtensionIdOf("/tmp/j3-idcheck.d6Wq/keyed", { ...manifest, key: KEY }, false),
    "ddjfmhhaopmcajebdlgpdmlekmmfphai",
  );
  // The same key as PEM, wrapped, names the same extension wherever its folder is.
  const pem = `-----BEGIN PUBLIC KEY-----\n${KEY.match(/.{1,64}/g)?.join("\n")}\n-----END PUBLIC KEY-----`;
  assert.strictEqual(
    unpackedExtensionIdOf("C:\\elsewhere", { ...manifest, key: pem }, true),
    "ddjfmhhaopmcajebdlgpdmlekmmfphai",
  );
});

it("counts what a version asks for beyond the person's agreement, a site asked as another pattern too", () => {
  const next = {
    ...manifest,
    permissions: ["storage", "tabs", "https://a.test/*"],
    host_permissions: ["https://b.test/*"],
    content_scripts: [{ matches: ["https://*.b.test/*"] }],
    optional_permissions: ["debugger"],
    optional_host_permissions: ["https://c.test/*"],
  };
  assert.deepStrictEqual(
    askedBeyond(next, {
      permissions: ["storage"],
      hosts: ["https://a.test/*", "https://b.test/*"],
    }),
    { permissions: ["tabs", "debugger"], hosts: ["https://c.test/*", "https://*.b.test/*"] },
  );
  assert.deepStrictEqual(askedBeyond(next, accessOf(next)), { permissions: [], hosts: [] });
});

it("orders versions number by number, as Chromium does, and knows no other", () => {
  assert.isAbove(compareVersions("1.10", "1.9") ?? 0, 0);
  assert.isBelow(compareVersions("2026.1124.1811", "2026.1201.0") ?? 0, 0);
  assert.strictEqual(compareVersions("1.0", "1.0.0"), 0);
  assert.isNull(compareVersions("1.02", "1.2"));
  assert.isNull(compareVersions("1.2.3.4.5", "1"));
  assert.isNull(compareVersions("65536", "1"));
});
