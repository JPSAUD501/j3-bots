// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { extensionLoaded, frameMayGo, pageMayGo } from "./policy.ts";

const PDF_VIEWER = "chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/index.html";

describe("where a tab's frames may go", () => {
  it("lets the PDF viewer show inside a page, and nowhere else", () => {
    assert.isTrue(frameMayGo(PDF_VIEWER, false));
    assert.isFalse(frameMayGo(PDF_VIEWER, true));
    assert.isFalse(
      frameMayGo("chrome-extension://abcdefghijklmnopabcdefghijklmnop/page.html", false),
    );
  });

  it("lets a tab show a loaded extension's pages while it is loaded", () => {
    const options = "chrome-extension://ddkjiahejlhfcafbddmgiahcphecmpfh/dashboard.html";
    assert.isFalse(pageMayGo(options));
    extensionLoaded("ddkjiahejlhfcafbddmgiahcphecmpfh", true);
    assert.isTrue(pageMayGo(options));
    assert.isTrue(frameMayGo(options, false));
    extensionLoaded("ddkjiahejlhfcafbddmgiahcphecmpfh", false);
    assert.isFalse(pageMayGo(options));
  });

  it("keeps every frame off the machine's files and the browser's own pages", () => {
    assert.isTrue(frameMayGo("https://example.com/", true));
    assert.isTrue(frameMayGo("about:blank", false));
    assert.isFalse(frameMayGo("file:///etc/passwd", false));
    assert.isFalse(frameMayGo("chrome://settings", false));
    assert.isFalse(frameMayGo("about:config", true));
  });

  it("shows the source of a website's page, and of nothing else", () => {
    assert.isTrue(pageMayGo("view-source:https://example.com/a?b"));
    assert.isTrue(pageMayGo("VIEW-SOURCE:http://example.com/"));
    assert.isFalse(pageMayGo("view-source:file:///etc/passwd"));
    assert.isFalse(pageMayGo("view-source:chrome://settings"));
    assert.isFalse(pageMayGo("view-source:view-source:https://example.com/"));
  });
});
