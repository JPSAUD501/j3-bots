// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vite-plus/test";
import { isOlder } from "./versions.ts";

describe("extension versions", () => {
  it("orders each part as a number", () => {
    expect(isOlder("1.9.0", "1.10.0")).toBe(true);
    expect(isOlder("1.10.0", "1.9.0")).toBe(false);
  });

  it("counts a missing part as 0", () => {
    expect(isOlder("1.0", "1.0.0")).toBe(false);
    expect(isOlder("1", "1.0.1")).toBe(true);
  });

  it("never calls what is not a version older", () => {
    expect(isOlder("dev", "1.0.0")).toBe(false);
  });
});
