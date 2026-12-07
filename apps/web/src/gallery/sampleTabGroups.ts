// SPDX-License-Identifier: AGPL-3.0-or-later
import { Cell, type Synced, type TabGroupsClient } from "@j3-bots/client-runtime";
import {
  NotFound,
  type SavedTabGroup,
  SavedTabGroupId,
  type SavedTabGroups,
} from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";

// The person's saved tab groups, kept in memory for the gallery and
// development as the server keeps them: in the order they were saved, and
// changed as asked.

const at = DateTime.makeUnsafe("2026-03-02T09:00:00Z");

const sampleGroups: ReadonlyArray<SavedTabGroup> = [
  {
    id: SavedTabGroupId.make("tabgroup_trip"),
    title: "Lisbon trip",
    color: "sky",
    tabs: [
      { title: "Flights to Lisbon", url: "https://flights.example/lis" },
      { title: "Alfama guesthouse", url: "https://stays.example/alfama" },
    ],
    savedAt: at,
  },
  {
    id: SavedTabGroupId.make("tabgroup_reading"),
    title: "",
    color: "orchid",
    tabs: [{ title: "Neighborhood News", url: "https://news.example/" }],
    savedAt: at,
  },
];

/** The saved groups client the gallery's browser uses: two groups, changed as asked. */
export function sampleTabGroups(): TabGroupsClient {
  let groups = sampleGroups;
  const state = new Cell<Synced<SavedTabGroups>>({
    _tag: "ready",
    value: { groups },
    stale: false,
  });
  let made = 0;
  const publish = () => state.set({ _tag: "ready", value: { groups }, stale: false });
  const notFound = Promise.resolve({
    _tag: "failed",
    failure: { _tag: "refused", error: new NotFound({ resource: "tab-group" }) },
  } as const);
  return {
    supported: new Cell(true),
    state,
    save: (group) => {
      made += 1;
      const saved = { ...group, id: SavedTabGroupId.make(`tabgroup_sample_${made}`), savedAt: at };
      groups = [...groups, saved];
      publish();
      return Promise.resolve({ _tag: "done", value: saved } as const);
    },
    update: (savedGroupId, group) => {
      const kept = groups.find((each) => each.id === savedGroupId);
      if (kept === undefined) return notFound;
      const updated = { ...kept, ...group };
      groups = groups.map((each) => (each.id === savedGroupId ? updated : each));
      publish();
      return Promise.resolve({ _tag: "done", value: updated } as const);
    },
    remove: (savedGroupId) => {
      if (!groups.some((each) => each.id === savedGroupId)) return notFound;
      groups = groups.filter((each) => each.id !== savedGroupId);
      publish();
      return Promise.resolve({ _tag: "done", value: undefined } as const);
    },
  };
}
