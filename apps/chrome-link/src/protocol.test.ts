// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserCookie } from "@j3-bots/contracts";
import { describe, expect, it } from "vite-plus/test";
import { partsOf } from "./protocol.ts";

// Cookies in parts each side's messages carry.

const cookie = (name: string): BrowserCookie => ({
  name,
  value: "v".repeat(200),
  domain: "x.test",
  hostOnly: false,
  path: "/",
  secure: true,
  httpOnly: true,
  sameSite: "lax",
  expires: 4_000_000_000,
});

describe("cookies in parts", () => {
  it("keep every change, removals first, each part under the budget", () => {
    const removed = Array.from({ length: 50 }, (_, at) => ({
      name: `gone${at}`,
      domain: "x.test",
      hostOnly: false,
      path: "/",
    }));
    const set = Array.from({ length: 50 }, (_, at) => cookie(`c${at}`));
    const parts = partsOf({ set, removed }, 4096);
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) expect(JSON.stringify(part).length).toBeLessThanOrEqual(4096);
    expect(parts.flatMap((part) => part.removed)).toEqual(removed);
    expect(parts.flatMap((part) => part.set)).toEqual(set);
    const firstSet = parts.findIndex((part) => part.set.length > 0);
    expect(parts.slice(firstSet + 1).every((part) => part.removed.length === 0)).toBe(true);
  });
});
