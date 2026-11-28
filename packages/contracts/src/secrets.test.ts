// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { loginMayGoTo } from "./secrets.ts";

describe("where a login may go", () => {
  it("goes over plain http only to the computer that loads the page, as Chromium counts it", () => {
    for (const url of [
      "https://example.com/login",
      "http://localhost:4792/login",
      "http://padaria.localhost:4792/entrar",
      "http://a.b.LOCALHOST./",
      "http://127.0.0.1/",
      "http://127.8.9.10:8080/",
      "http://[::1]:3000/",
    ])
      assert.isTrue(loginMayGoTo(new URL(url)), url);
    for (const url of [
      "http://example.com/login",
      "http://localhost.example.com/",
      "http://notlocalhost/",
      "http://192.168.1.20/",
      "ftp://localhost/",
    ])
      assert.isFalse(loginMayGoTo(new URL(url)), url);
  });
});
