// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { appScheme, extensionLoaded, frameMayGo, frameMayStart, pageMayGo } from "./policy.ts";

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

describe("a link for another app", () => {
  it("names the scheme of a link another app may open", () => {
    assert.strictEqual(appScheme("mailto:ana@example.com"), "mailto");
    assert.strictEqual(appScheme("ZoomMtg://zoom.us/join?confno=1"), "zoommtg");
    assert.strictEqual(appScheme("ms-teams:/l/meetup-join"), "ms-teams");
  });

  it("never hands over a file, a script, a drive, or what the browser shows itself", () => {
    for (const url of [
      "file:///etc/passwd",
      "javascript:alert(1)",
      "C:/Windows/system32/notepad.exe",
      "view-source:https://example.com/",
      "shell:startup",
      "https://example.com/",
      "data:text/html,hi",
      "chrome://settings",
      "not a link",
    ])
      assert.isNull(appScheme(url), url);
  });

  it("lets a frame start for such a link, which shows no page, and no further", () => {
    assert.isTrue(frameMayStart("zoommtg://zoom.us/join", true));
    assert.isFalse(frameMayGo("zoommtg://zoom.us/join", true));
    assert.isFalse(frameMayStart("file:///etc/passwd", true));
  });
});
