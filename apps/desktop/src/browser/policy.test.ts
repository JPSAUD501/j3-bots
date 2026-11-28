// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { frameMayGo } from "./policy.ts";

const PDF_VIEWER = "chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/index.html";

describe("where a tab's frames may go", () => {
  it("lets the PDF viewer show inside a page, and nowhere else", () => {
    assert.isTrue(frameMayGo(PDF_VIEWER, false));
    assert.isFalse(frameMayGo(PDF_VIEWER, true));
    assert.isFalse(
      frameMayGo("chrome-extension://abcdefghijklmnopabcdefghijklmnop/page.html", false),
    );
  });

  it("keeps every frame off the machine's files and the browser's own pages", () => {
    assert.isTrue(frameMayGo("https://example.com/", true));
    assert.isTrue(frameMayGo("about:blank", false));
    assert.isFalse(frameMayGo("file:///etc/passwd", false));
    assert.isFalse(frameMayGo("chrome://settings", false));
    assert.isFalse(frameMayGo("about:config", true));
  });
});
