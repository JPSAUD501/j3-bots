// SPDX-License-Identifier: AGPL-3.0-or-later
import type { IntentResult } from "@j3-bots/client-runtime";
import { type Bookmark, BookmarkId, BOOKMARKS_BAR, type NewBookmark } from "@j3-bots/contracts";
import type { ImportedBookmark } from "@j3-bots/desktop-bridge/browserImport";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";
import { writeImportedBookmarks } from "./bookmarks";

const NAMES = {
  import: "Imported from Firefox",
  roots: { other: "Other bookmarks", mobile: "Mobile bookmarks", menu: "Bookmarks menu" },
  untitled: "Untitled folder",
};

/** A server that keeps up to `room` bookmarks, and what it was asked to add, by parent. */
const server = (room = Infinity) => {
  const added: Array<string> = [];
  const add = (parent: BookmarkId, bookmark: NewBookmark): Promise<IntentResult<Bookmark>> => {
    if (added.length >= room)
      return Promise.resolve({ _tag: "failed", failure: { _tag: "unexpected" } });
    const id = BookmarkId.make(`b${added.length}`);
    added.push(
      `${parent} > ${id} ${bookmark._tag === "link" ? `${bookmark.title} ${bookmark.url}` : `[${bookmark.title}]`}`,
    );
    const placed = {
      id,
      parent,
      addedBy: { _tag: "person" as const },
      addedAt: DateTime.nowUnsafe(),
    };
    return Promise.resolve({
      _tag: "done",
      value:
        bookmark._tag === "link"
          ? { _tag: "link", ...placed, title: bookmark.title, url: bookmark.url }
          : { _tag: "folder", ...placed, title: bookmark.title, ownedBy: null },
    });
  };
  return { added, add };
};

const flat: ReadonlyArray<ImportedBookmark> = [
  { _tag: "link", title: "Docs", url: "https://docs.example.com/", parent: "bar" },
  { _tag: "folder", title: "", parent: "bar" },
  { _tag: "link", title: "Board", url: "https://board.example.com/", parent: 1 },
  { _tag: "link", title: "Recipes", url: "https://recipes.example.org/", parent: "menu" },
];

describe("writeImportedBookmarks", () => {
  it("puts the import in one folder on the bar, the bar's straight in it, each other root a folder", async () => {
    const { added, add } = server();
    expect(await writeImportedBookmarks(add, flat, NAMES)).toEqual({ added: 3, complete: true });
    expect(added).toEqual([
      `${BOOKMARKS_BAR} > b0 [Imported from Firefox]`,
      "b0 > b1 Docs https://docs.example.com/",
      "b0 > b2 [Untitled folder]",
      "b2 > b3 Board https://board.example.com/",
      "b0 > b4 [Bookmarks menu]",
      "b4 > b5 Recipes https://recipes.example.org/",
    ]);
  });

  it("stops at the first bookmark the server refuses, saying how many it added", async () => {
    const { add } = server(3);
    expect(await writeImportedBookmarks(add, flat, NAMES)).toEqual({ added: 1, complete: false });
  });
});
