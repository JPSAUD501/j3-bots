// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import { switchableSite } from "./sites.ts";

// A host's mode in uBO Lite holds for the hosts under it, and `all-urls` is
// every site's: a switch is turned only for a page's own site.

it("takes an address's host only when it names one site", () => {
  for (const host of [
    "example.com",
    "news.example.co.uk",
    "someone.github.io",
    "news.example.test",
    "127.0.0.1",
    "[::1]",
  ])
    assert.strictEqual(switchableSite(host), host, host);
  for (const host of ["all-urls", "localhost", "com", "co.uk", "github.io", "", "Example.com"])
    assert.isNull(switchableSite(host), host);
});
