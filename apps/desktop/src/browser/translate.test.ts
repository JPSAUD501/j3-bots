// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { BrowserExtensionId } from "@j3-bots/contracts";
import { onTheWeb, translateWay } from "./translate.ts";

const DEEPL = BrowserExtensionId.make("cofdbpoegempjloogbagkncekinflcnj");
const IMMERSIVE = BrowserExtensionId.make("bpoadfkcbjbfhfodiogcnhhhpibjhbnh");
const OTHER = BrowserExtensionId.make("ddkjiahejlhfcafbddmgiahcphecmpfh");

describe("Translate this page", () => {
  it("opens the store's page of DeepL's extension with no translator added", () => {
    assert.deepStrictEqual(translateWay([{ id: OTHER, running: true }]), {
      _tag: "store",
      url: `https://chromewebstore.google.com/detail/${DEEPL}`,
    });
  });

  it("opens the popup of a translator that runs, DeepL's first", () => {
    assert.deepStrictEqual(translateWay([{ id: IMMERSIVE, running: true }]), {
      _tag: "popup",
      extension: IMMERSIVE,
    });
    assert.deepStrictEqual(
      translateWay([
        { id: IMMERSIVE, running: true },
        { id: DEEPL, running: true },
      ]),
      { _tag: "popup", extension: DEEPL },
    );
    assert.deepStrictEqual(
      translateWay([
        { id: DEEPL, running: false },
        { id: IMMERSIVE, running: true },
      ]),
      { _tag: "popup", extension: IMMERSIVE },
    );
  });

  it("leads to the extensions page when the translators added are turned off", () => {
    assert.deepStrictEqual(translateWay([{ id: DEEPL, running: false }]), { _tag: "extensions" });
  });

  it("translates only a web page", () => {
    assert.isTrue(onTheWeb("https://example.com/story"));
    assert.isTrue(onTheWeb("http://example.com/"));
    assert.isFalse(onTheWeb("file:///home/story.html"));
    assert.isFalse(onTheWeb("chrome-extension://abc/page.html"));
    assert.isFalse(onTheWeb(""));
  });
});
