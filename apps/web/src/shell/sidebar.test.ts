// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment happy-dom
import { describe, expect, it } from "vite-plus/test";
import { sidebarCollapsed } from "./sidebar";

const open = { collapsed: false, autoCollapse: true };
const folded = { collapsed: true, autoCollapse: true };

describe("whether the roster shows as its rail of faces", () => {
  it("is as the person left it with no browser beside the conversation", () => {
    expect(sidebarCollapsed(open, null, null)).toBe(false);
    expect(sidebarCollapsed(folded, null, null)).toBe(true);
  });

  it("folds while a browser is beside the conversation, and comes back as it was after", () => {
    expect(sidebarCollapsed(open, { opening: 1 }, null)).toBe(true);
    expect(sidebarCollapsed(open, null, { opening: 1, collapsed: true })).toBe(false);
  });

  it("stays unfolded for the rest of an opening the person unfolded it in, and only that one", () => {
    const unfolded = { opening: 1, collapsed: false };
    expect(sidebarCollapsed(open, { opening: 1 }, unfolded)).toBe(false);
    expect(sidebarCollapsed(folded, { opening: 1 }, unfolded)).toBe(false);
    expect(sidebarCollapsed(open, { opening: 2 }, unfolded)).toBe(true);
  });

  it("ignores the browser with the setting off", () => {
    expect(sidebarCollapsed({ ...open, autoCollapse: false }, { opening: 1 }, null)).toBe(false);
  });
});
