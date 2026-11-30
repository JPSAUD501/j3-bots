// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import { storeExtensionOf } from "./extensionStore.ts";

const ID = "eimadpbcbfnmbkopoojfekhnkhdbieeh";

it("reads an extension's id from what the person pastes: the id, or its page in the store", () => {
  for (const given of [
    ID,
    `  ${ID}\n`,
    `https://chromewebstore.google.com/detail/dark-reader/${ID}`,
    `https://chromewebstore.google.com/detail/${ID}?hl=pt-BR`,
    `https://chromewebstore.google.com/detail/dark-reader/${ID}/reviews`,
    `https://chrome.google.com/webstore/detail/dark-reader/${ID}`,
  ])
    assert.strictEqual(storeExtensionOf(given), ID, given);
});

it("takes no id from a page that is not the store's, or from an address that only holds one", () => {
  for (const given of [
    `http://chromewebstore.google.com/detail/dark-reader/${ID}`,
    `https://chromewebstore.google.com.example.test/detail/${ID}`,
    `https://example.test/detail/${ID}`,
    `https://chrome.google.com/detail/${ID}`,
    `https://chromewebstore.google.com/search/${ID}`,
    `https://chromewebstore.google.com/detail/${ID.toUpperCase()}`,
    "dark reader",
  ])
    assert.isNull(storeExtensionOf(given), given);
});
