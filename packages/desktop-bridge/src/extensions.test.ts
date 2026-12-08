// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import { siteFromInput, siteShown } from "./extensions.ts";

it("reads a site the person types as Chrome's site lists take one", () => {
  const read = (input: string) => siteFromInput(input);
  assert.strictEqual(read("example.com"), "*://example.com/*");
  assert.strictEqual(read("  Example.COM/ "), "*://example.com/*");
  assert.strictEqual(read("https://mail.example.com"), "https://mail.example.com/*");
  assert.strictEqual(read("*.example.com"), "*://*.example.com/*");
  assert.strictEqual(read("[*.]example.com"), "*://*.example.com/*");
  assert.strictEqual(read("http://localhost:3000"), "http://localhost:3000/*");
  assert.strictEqual(read("http://example.com:80"), "http://example.com:80/*");
  assert.strictEqual(read("127.0.0.1"), "*://127.0.0.1/*");
  assert.strictEqual(read("bücher.example"), "*://xn--bcher-kva.example/*");
  for (const none of [
    "",
    "*",
    "*.",
    "https://example.com/path",
    "ftp://example.com",
    "a.*.example.com",
    "user@example.com",
    "example.com?x",
    "example.com:",
    "example.com:99999",
  ])
    assert.isNull(read(none), none);
});

it("shows a site with no path, and no scheme where it is both", () => {
  assert.strictEqual(siteShown("*://example.com/*"), "example.com");
  assert.strictEqual(siteShown("https://*.example.com:8443/*"), "https://*.example.com:8443");
});
