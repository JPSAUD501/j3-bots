// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "@effect/vitest";
import { readSession } from "./sessionStore.ts";

const TAB = {
  ref: "tab_one",
  url: "https://example.com/",
  internal: null,
  automated: false,
  pinned: false,
  muted: false,
  device: null,
};
const PLACE = { x: 40, y: 60, width: 1200, height: 800, maximized: false };
const GROUP = { id: "group-one", title: "Trip", color: "teal", collapsed: true };

describe("the browser's kept session", () => {
  it("reads each window's tabs, groups, front and place", () => {
    const session = {
      windows: [
        { tabs: [{ ...TAB, group: GROUP.id }], groups: [GROUP], front: TAB.ref, place: PLACE },
      ],
    };
    expect(readSession(JSON.stringify(session))).toEqual(session);
  });

  it("reads the one window 0.20.0 kept, with no place or group of its own", () => {
    expect(readSession(JSON.stringify({ tabs: [TAB], front: TAB.ref }))).toEqual({
      windows: [{ tabs: [{ ...TAB, group: null }], groups: [], front: TAB.ref, place: null }],
    });
  });

  it("reads nothing from a file it cannot make out", () => {
    expect(readSession("{")).toBeNull();
    expect(readSession(JSON.stringify({ windows: [{ tabs: "none" }] }))).toBeNull();
  });
});
