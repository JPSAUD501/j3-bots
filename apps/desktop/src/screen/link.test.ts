// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import { carriesPictures } from "./link.ts";

it("sends the screen only encrypted, or to a server on this computer", () => {
  for (const origin of [
    "https://bots.example.com",
    "http://localhost:7423",
    "http://127.0.0.1:7423",
    "http://[::1]:7423",
  ]) {
    assert.isTrue(carriesPictures(origin), origin);
  }
  for (const origin of [
    "http://192.168.0.10:7423",
    "http://bots.example.com",
    "http://127.0.0.1.example.com",
    "http://localhost.example.com",
  ]) {
    assert.isFalse(carriesPictures(origin), origin);
  }
});
