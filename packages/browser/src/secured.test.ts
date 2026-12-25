// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { inPrivateNetwork, securedAddress } from "./secured.ts";

describe("the addresses tried over a secure connection first", () => {
  it("tries a public site's, at its port, path and all", () => {
    for (const [plain, secured] of [
      ["http://example.com", "https://example.com/"],
      ["http://shop.example.co.uk/a?b#c", "https://shop.example.co.uk/a?b#c"],
      ["http://example.com:8080/", "https://example.com:8080/"],
      ["http://myapp.vercel.app/", "https://myapp.vercel.app/"],
      ["http://8.8.8.8/", "https://8.8.8.8/"],
    ] as const)
      assert.strictEqual(securedAddress(plain), secured);
  });

  it("leaves alone this computer, and what a home or an office has", () => {
    for (const plain of [
      "http://localhost:5173/",
      "http://shop.localhost/",
      "http://127.0.0.1/",
      "http://[::1]:3000/",
      "http://192.168.0.1/",
      "http://10.0.0.8:631/",
      "http://100.100.1.2/",
      "http://169.254.10.1/",
      "http://[fd12::1]/",
      "http://[fe80::1]/",
      "http://router/",
      "http://printer.local/",
      "http://nas.lan:5000/",
      "http://wiki.internal/",
      "https://example.com/",
      "about:blank",
    ])
      assert.isNull(securedAddress(plain), plain);
  });

  it("knows a public-looking name that leads into a private network", () => {
    assert.isTrue(inPrivateNetwork(["192.168.178.1"]));
    assert.isTrue(inPrivateNetwork(["127.0.0.1"]));
    assert.isTrue(inPrivateNetwork(["2001:4860:4860::8888", "fd00::1"]));
    assert.isFalse(inPrivateNetwork(["93.184.215.14", "2606:2800:21f::1"]));
    assert.isFalse(inPrivateNetwork([]));
  });
});
