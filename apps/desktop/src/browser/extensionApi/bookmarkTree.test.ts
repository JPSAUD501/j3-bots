// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import {
  type Bookmark,
  BOOKMARKS_BAR,
  BookmarkId,
  type BookmarkLibrary,
  BookmarkUrl,
  OTHER_BOOKMARKS,
} from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";
import { changesOf, chromeIdOf, searchTree, treeOf } from "./bookmarkTree.ts";

const TITLES = { bar: "Bookmarks bar", other: "Other bookmarks" };
const PERSON = { _tag: "person" } as const;
const AT = DateTime.makeUnsafe("2026-12-01T10:00:00Z");

type Link = Extract<Bookmark, { readonly _tag: "link" }>;
const link = (id: string, parent: BookmarkId, title: string, url: string): Link => ({
  _tag: "link",
  id: BookmarkId.make(id),
  parent,
  title,
  url: BookmarkUrl.make(url),
  addedBy: PERSON,
  addedAt: AT,
});
const folder = (id: string, parent: BookmarkId, title: string): Bookmark => ({
  _tag: "folder",
  id: BookmarkId.make(id),
  parent,
  title,
  ownedBy: null,
  addedBy: PERSON,
  addedAt: AT,
});
const tree = (...bookmarks: ReadonlyArray<Bookmark>) => {
  const library: BookmarkLibrary = { bookmarks };
  return treeOf(library);
};
/** The events, each as its name and the id it is about. */
const told = (events: ReturnType<typeof changesOf>) =>
  events.map((event) => `${event.name.slice("bookmarks.".length)} ${String(event.args[0])}`);

const TRIPS = BookmarkId.make("bookmark_trips");
const HARBOR = link("bookmark_harbor", BOOKMARKS_BAR, "Harbor News", "https://harbor.example/");
const TIDES = link("bookmark_tides", BOOKMARKS_BAR, "Tide tables", "https://tides.example/today");
const FERRY = link("bookmark_ferry", BOOKMARKS_BAR, "Ferry times", "https://ferry.example/");

describe("bookmark changes as Chrome's events", () => {
  it("tells a folder made with a bookmark in it parent first, and its removal once", () => {
    const empty = tree(HARBOR);
    const filled = tree(HARBOR, folder("bookmark_trips", OTHER_BOOKMARKS, "Trips"), {
      ...TIDES,
      parent: TRIPS,
    });
    assert.deepStrictEqual(told(changesOf(empty, filled, TITLES)), [
      "onCreated bookmark_trips",
      "onCreated bookmark_tides",
    ]);
    const removed = changesOf(filled, empty, TITLES);
    assert.deepStrictEqual(told(removed), ["onRemoved bookmark_trips"]);
    // What was under the folder goes with it, in the removed node.
    const [, info] = removed[0]?.args ?? [];
    assert.deepStrictEqual(info, {
      parentId: chromeIdOf(OTHER_BOOKMARKS),
      index: 0,
      node: {
        id: "bookmark_trips",
        parentId: "2",
        index: 0,
        title: "Trips",
        dateAdded: DateTime.toEpochMillis(AT),
        syncing: true,
        children: [
          {
            id: "bookmark_tides",
            parentId: "bookmark_trips",
            index: 0,
            title: "Tide tables",
            url: "https://tides.example/today",
            dateAdded: DateTime.toEpochMillis(AT),
            syncing: true,
          },
        ],
      },
    });
  });

  it("tells only the bookmark moved within its folder, not those it passed", () => {
    const before = tree(HARBOR, TIDES, FERRY);
    const after = tree(FERRY, HARBOR, TIDES);
    const events = changesOf(before, after, TITLES);
    assert.deepStrictEqual(told(events), ["onMoved bookmark_ferry"]);
    assert.deepStrictEqual(events[0]?.args[1], {
      parentId: "1",
      index: 0,
      oldParentId: "1",
      oldIndex: 2,
    });
  });

  it("tells a bookmark moved to another folder, and a new title or address", () => {
    const before = tree(HARBOR, TIDES);
    const after = tree(
      { ...HARBOR, title: "Harbor" },
      { ...TIDES, parent: OTHER_BOOKMARKS, url: BookmarkUrl.make("https://tides.example/") },
    );
    const events = changesOf(before, after, TITLES);
    assert.deepStrictEqual(told(events), [
      "onMoved bookmark_tides",
      "onChanged bookmark_harbor",
      "onChanged bookmark_tides",
    ]);
    assert.deepStrictEqual(events[0]?.args[1], {
      parentId: "2",
      index: 0,
      oldParentId: "1",
      oldIndex: 1,
    });
    assert.deepStrictEqual(events[2]?.args[1], {
      title: "Tide tables",
      url: "https://tides.example/",
    });
  });
});

describe("bookmark search", () => {
  const library = tree(HARBOR, TIDES, folder("bookmark_trips", OTHER_BOOKMARKS, "Harbor trips"));

  it("finds every word in the title or the address, folders too", () => {
    assert.deepStrictEqual(searchTree(library, "harbor"), [
      BookmarkId.make("bookmark_harbor"),
      TRIPS,
    ]);
    assert.deepStrictEqual(searchTree(library, "tide today"), [BookmarkId.make("bookmark_tides")]);
    assert.deepStrictEqual(searchTree(library, "harbor tide"), []);
  });

  it("finds an address or a title only as given whole, and no folder by an address", () => {
    assert.deepStrictEqual(searchTree(library, { url: "https://harbor.example" }), [
      BookmarkId.make("bookmark_harbor"),
    ]);
    assert.deepStrictEqual(searchTree(library, { title: "Harbor" }), []);
    assert.deepStrictEqual(searchTree(library, { title: "Harbor trips" }), [TRIPS]);
  });
});
