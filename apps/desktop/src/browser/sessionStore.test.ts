// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "@effect/vitest";
import { readSession } from "./sessionStore.ts";

const TAB = {
  ref: "tab_one",
  url: "https://example.com/",
  icon: null,
  internal: null,
  automated: false,
  pinned: false,
  muted: false,
  device: null,
};
const PLACE = { x: 40, y: 60, width: 1200, height: 800, maximized: false };
const GROUP = {
  id: "group-one",
  title: "Trip",
  color: "teal",
  collapsed: true,
  saved: "tabgroup-trip",
};

const HISTORY = {
  pages: [
    { url: "about:blank", title: "" },
    { url: "https://example.com/", title: "Example", pageState: "AAAA" },
    { url: "https://example.com/next", title: "Next" },
  ],
  index: 1,
};

describe("the browser's kept session", () => {
  it("reads each window's tabs with their pages, groups, front, place and name, and what was closed", () => {
    const window = {
      tabs: [{ ...TAB, group: GROUP.id, history: HISTORY }],
      groups: [GROUP],
      front: TAB.ref,
      place: PLACE,
      name: "Work",
    };
    const session = {
      windows: [window],
      closed: [
        { _tag: "window", window },
        {
          _tag: "group",
          index: 1,
          group: GROUP,
          tabs: [{ url: TAB.url, internal: null, pinned: false, history: HISTORY }],
        },
        {
          _tag: "tab",
          index: 0,
          group: null,
          tab: { url: "", internal: "history", pinned: true, history: null },
        },
      ],
    };
    expect(readSession(JSON.stringify(session))).toEqual(session);
  });

  it("reads a tab an earlier release kept, with no pages, no window name, no saved group, and nothing closed", () => {
    const { saved: _, ...unsaved } = GROUP;
    const session = {
      windows: [
        { tabs: [{ ...TAB, group: GROUP.id }], groups: [unsaved], front: TAB.ref, place: PLACE },
      ],
    };
    expect(readSession(JSON.stringify(session))).toEqual({
      windows: [
        {
          tabs: [{ ...TAB, group: GROUP.id, history: null }],
          groups: [{ ...unsaved, saved: null }],
          front: TAB.ref,
          place: PLACE,
          name: "",
        },
      ],
      closed: [],
    });
  });

  it("reads the one window 0.20.0 kept, with no place or group of its own", () => {
    expect(readSession(JSON.stringify({ tabs: [TAB], front: TAB.ref }))).toEqual({
      windows: [
        {
          tabs: [{ ...TAB, group: null, history: null }],
          groups: [],
          front: TAB.ref,
          place: null,
          name: "",
        },
      ],
      closed: [],
    });
  });

  it("reads nothing from a file it cannot make out", () => {
    expect(readSession("{")).toBeNull();
    expect(readSession(JSON.stringify({ windows: [{ tabs: "none" }] }))).toBeNull();
    // A page shown past the pages kept.
    const beyond = { ...TAB, history: { ...HISTORY, index: 3 } };
    expect(
      readSession(JSON.stringify({ windows: [{ tabs: [beyond], front: null, place: null }] })),
    ).toBeNull();
  });
});
