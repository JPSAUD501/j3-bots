// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { BrowserExtensionId } from "@j3-bots/contracts";
import { translatable, translateWay } from "./translate.ts";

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

  it("presses the button of a translator that runs, DeepL's first", () => {
    assert.deepStrictEqual(translateWay([{ id: IMMERSIVE, running: true }]), {
      _tag: "press",
      extension: IMMERSIVE,
    });
    assert.deepStrictEqual(
      translateWay([
        { id: IMMERSIVE, running: true },
        { id: DEEPL, running: true },
      ]),
      { _tag: "press", extension: DEEPL },
    );
    assert.deepStrictEqual(
      translateWay([
        { id: DEEPL, running: false },
        { id: IMMERSIVE, running: true },
      ]),
      { _tag: "press", extension: IMMERSIVE },
    );
  });

  it("leads to the extensions page when the translators added are turned off", () => {
    assert.deepStrictEqual(translateWay([{ id: DEEPL, running: false }]), { _tag: "extensions" });
  });

  it("translates only a web page", () => {
    assert.isTrue(translatable("https://example.com/story", []));
    assert.isTrue(translatable("http://example.com/", []));
    assert.isFalse(translatable("file:///home/story.html", []));
    assert.isFalse(translatable("chrome-extension://abc/page.html", []));
    assert.isFalse(translatable("", []));
  });

  it("leaves out the Chrome Web Store's pages, where no extension runs", () => {
    assert.isFalse(translatable(`https://chromewebstore.google.com/detail/${DEEPL}`, []));
    assert.isFalse(translatable("https://chrome.google.com/webstore/category/extensions", []));
    assert.isTrue(translatable("https://chrome.google.com/webstorefront", []));
  });

  it("leaves out a PDF, which Chromium's viewer shows", () => {
    const viewer = "chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/index.html";
    assert.isFalse(translatable("https://example.com/paper.pdf", [viewer]));
    assert.isTrue(
      translatable("https://example.com/story", [
        "https://example.com/story",
        "https://ads.example/",
      ]),
    );
  });
});
