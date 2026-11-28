// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { webLinksIn } from "./webLinkArgs.ts";

describe("the web links a launch is given", () => {
  it("takes whole web addresses, never a switch, a path, another scheme or a user's credentials", () => {
    assert.deepStrictEqual(
      webLinksIn([
        "/opt/J3 Bots/j3-bots",
        "--hidden",
        "https://example.com/a b?q=1#top",
        "HTTP://Example.org",
        "file:///etc/passwd",
        "j3bots://open/b_1",
        "https://ana:secret@example.com/",
        "https://",
      ]),
      ["https://example.com/a%20b?q=1#top", "http://example.org/"],
    );
  });
});
