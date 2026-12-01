// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vite-plus/test";
import { showAppearance } from "./preferences";

describe("what this browser keeps of the person's look", () => {
  beforeEach(() => localStorage.clear());

  it("keeps light or dark for the next first paint, and nothing for the system's", () => {
    showAppearance("dark");
    expect(localStorage.getItem("j3:appearance")).toBe("dark");
    showAppearance("system");
    expect(localStorage.getItem("j3:appearance")).toBeNull();
  });
});
