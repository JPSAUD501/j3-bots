// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "@effect/vitest";
import { appUserAgent, chromiumUserAgent } from "./userAgent.ts";

const ENGINE = "AppleWebKit/537.36 (KHTML, like Gecko)";
const TAIL = "Chrome/152.0.7977.169 Electron/44.10.1 Safari/537.36";

describe("the browser's user agent", () => {
  it("is the one a Chromium build of the same version sends on each system", () => {
    for (const [platform, named] of [
      ["linux", "X11; Linux x86_64"],
      ["win32", "Windows NT 10.0; Win64; x64"],
      ["darwin", "Macintosh; Intel Mac OS X 10_15_7"],
    ] as const) {
      expect(chromiumUserAgent(platform, "152.0.7977.169")).toBe(
        `Mozilla/5.0 (${named}) ${ENGINE} Chrome/152.0.0.0 Safari/537.36`,
      );
    }
  });
});

describe("the app's own user agent", () => {
  it("names the app J3 in development and when packaged, the rest of Electron's agent as it is", () => {
    for (const [platform, app] of [
      ["X11; Linux x86_64", "@j3-bots/desktop/0.0.0"],
      ["Windows NT 10.0; Win64; x64", "J3Bots/0.21.0"],
      ["Macintosh; Intel Mac OS X 10_15_7", "J3 Bots/0.21.0"],
    ] as const) {
      const agent = appUserAgent(`Mozilla/5.0 (${platform}) ${ENGINE} ${app} ${TAIL}`, "0.21.0");
      expect(agent).toBe(`Mozilla/5.0 (${platform}) ${ENGINE} J3/0.21.0 ${TAIL}`);
      expect(agent).not.toMatch(/bot/i);
    }
  });

  it("adds the token where Electron gave none", () => {
    expect(appUserAgent(`Mozilla/5.0 (X11; Linux x86_64) ${ENGINE} ${TAIL}`, "0.21.0")).toBe(
      `Mozilla/5.0 (X11; Linux x86_64) ${ENGINE} J3/0.21.0 ${TAIL}`,
    );
  });
});
