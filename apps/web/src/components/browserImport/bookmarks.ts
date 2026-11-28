// SPDX-License-Identifier: AGPL-3.0-or-later
import type { IntentResult } from "@j3-bots/client-runtime";
import {
  type Bookmark,
  type BookmarkId,
  BOOKMARKS_BAR,
  MAX_BOOKMARK_TITLE_LENGTH,
  type NewBookmark,
} from "@j3-bots/contracts";
import type { ImportBookmarkRoot, ImportedBookmark } from "@j3-bots/desktop-bridge/browserImport";

// Another browser's bookmarks, written to the server's: all in one folder on
// the bookmarks bar named after that browser, its bar's own straight in it
// and each of its other folders as a folder there. Nothing the person has
// is moved or replaced, and the whole import can be deleted at once.

/** The names the folders made for an import take, in the person's language. */
export interface ImportFolderNames {
  /** The folder on the bar that holds the whole import. */
  readonly import: string;
  /** The other browser's own folders, by the root they stand for; the bar's has none. */
  readonly roots: Readonly<Record<Exclude<ImportBookmarkRoot, "bar">, string>>;
  /** A folder that had no name, which a folder here must have. */
  readonly untitled: string;
}

/** How writing went: the bookmarks added, and whether every one was. */
export interface BookmarksWritten {
  readonly added: number;
  readonly complete: boolean;
}

type Add = (parent: BookmarkId, bookmark: NewBookmark) => Promise<IntentResult<Bookmark>>;

const folderTitle = (title: string, untitled: string) =>
  (title.trim() === "" ? untitled : title.trim()).slice(0, MAX_BOOKMARK_TITLE_LENGTH);

/**
 * Writes `bookmarks` with `add`, one at a time, each folder before what it
 * holds. Stops at the first the server refuses, as when it is full.
 */
export const writeImportedBookmarks = async (
  add: Add,
  bookmarks: ReadonlyArray<ImportedBookmark>,
  names: ImportFolderNames,
): Promise<BookmarksWritten> => {
  let added = 0;
  const folder = async (parent: BookmarkId, title: string) => {
    const made = await add(parent, { _tag: "folder", title });
    return made._tag === "done" ? made.value.id : null;
  };
  const top = await folder(BOOKMARKS_BAR, folderTitle(names.import, names.untitled));
  if (top === null) return { added, complete: false };
  const roots = new Map<ImportBookmarkRoot, BookmarkId>([["bar", top]]);
  const made = new Map<number, BookmarkId>();
  for (const [index, bookmark] of bookmarks.entries()) {
    let parent: BookmarkId | null | undefined;
    if (typeof bookmark.parent === "number") parent = made.get(bookmark.parent);
    else {
      parent = roots.get(bookmark.parent);
      if (parent === undefined && bookmark.parent !== "bar") {
        parent = await folder(top, names.roots[bookmark.parent]);
        if (parent !== null) roots.set(bookmark.parent, parent);
      }
    }
    // A folder that was not made takes nothing in.
    if (parent === undefined || parent === null) return { added, complete: false };
    if (bookmark._tag === "folder") {
      const id = await folder(parent, folderTitle(bookmark.title, names.untitled));
      if (id === null) return { added, complete: false };
      made.set(index, id);
      continue;
    }
    const link = await add(parent, { _tag: "link", title: bookmark.title, url: bookmark.url });
    if (link._tag !== "done") return { added, complete: false };
    added++;
  }
  return { added, complete: true };
};
