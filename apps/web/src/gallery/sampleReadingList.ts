// SPDX-License-Identifier: AGPL-3.0-or-later
import { Cell, type ReadingListClient, type Synced } from "@j3-bots/client-runtime";
import { type ReadingList, type ReadingListEntry, ReadingListEntryId } from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";

// The gallery's reading list: two pages to read and one read, changed as asked.

const at = DateTime.makeUnsafe("2026-03-02T09:00:00Z");

const entry = (id: string, title: string, url: string, read: boolean): ReadingListEntry => ({
  id: ReadingListEntryId.make(id),
  url,
  title,
  addedAt: at,
  readAt: read ? at : null,
});

/** The reading list client the gallery's browser uses. */
export function sampleReadingList(): ReadingListClient {
  let entries: ReadonlyArray<ReadingListEntry> = [
    entry("rl_trains", "Night trains across Europe", "https://travel.example/night-trains", false),
    entry("rl_bread", "A slower sourdough", "https://kitchen.example/sourdough", false),
    entry("rl_maps", "How maps got their colors", "https://maps.example/colors", true),
  ];
  const state = new Cell<Synced<ReadingList>>({ _tag: "ready", value: { entries }, stale: false });
  const publish = () => state.set({ _tag: "ready", value: { entries }, stale: false });
  let made = 0;
  return {
    supported: new Cell(true),
    state,
    add: (url, title) => {
      made += 1;
      const added = entry(`rl_sample_${made}`, title, url, false);
      entries = [added, ...entries.filter((each) => each.url !== url)];
      publish();
      return Promise.resolve({ _tag: "done", value: added });
    },
    mark: (entryId, read) => {
      entries = entries.map((each) =>
        each.id === entryId ? { ...each, readAt: read ? at : null } : each,
      );
      publish();
      return Promise.resolve({ _tag: "done", value: undefined });
    },
    remove: (entryId) => {
      entries = entries.filter((each) => each.id !== entryId);
      publish();
      return Promise.resolve({ _tag: "done", value: undefined });
    },
  };
}
