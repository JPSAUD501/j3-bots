// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type Bookmark,
  type BookmarkId,
  type BookmarkLibrary,
  BOOKMARKS_BAR,
  type BotId,
  OTHER_BOOKMARKS,
} from "@j3-bots/contracts";

// The person's bookmarks as a bot reads them through `browser_bookmarks`:
// each with the folders it sits in, found by words, or a folder's own.

/** What the two roots are called to a bot. */
const ROOT_NAMES: ReadonlyMap<BookmarkId, string> = new Map([
  [BOOKMARKS_BAR, "Bookmarks bar"],
  [OTHER_BOOKMARKS, "Other bookmarks"],
]);

/** A bookmark as a bot reads it. */
export interface ReadBookmark {
  readonly id: BookmarkId;
  readonly title: string;
  readonly url: string;
  /** The folders it sits in, from its root: `Bookmarks bar / Travel`. */
  readonly folder: string;
  readonly addedByYou: boolean;
}

/** A folder's own, as a bot reads them. */
export type FolderItem =
  | {
      readonly kind: "folder";
      readonly id: BookmarkId;
      readonly title: string;
      readonly yours: boolean;
      readonly holds: number;
    }
  | (Omit<ReadBookmark, "folder"> & { readonly kind: "bookmark" });

/** Text with case and accents set aside, for matching words. */
const folded = (text: string) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("en");

/** How many bookmarks a bot's search returns at most. */
export const BOOKMARKS_FOUND = 50;

/** How many of a folder's own a bot's listing returns at most. */
export const BOOKMARKS_LISTED = 200;

/** The library read for one bot: paths, search and folders. */
export const readingFor = (library: BookmarkLibrary, botId: BotId) => {
  const byId = new Map(library.bookmarks.map((bookmark) => [bookmark.id, bookmark]));
  const children = (parent: BookmarkId) =>
    library.bookmarks.filter((bookmark) => bookmark.parent === parent);

  /** The folders from the root down to `id`, `id` included. */
  const pathOf = (id: BookmarkId): string => {
    const names: Array<string> = [];
    for (let at: BookmarkId | undefined = id; at !== undefined;) {
      const root = ROOT_NAMES.get(at);
      if (root !== undefined) {
        names.unshift(root);
        break;
      }
      const found: Bookmark | undefined = byId.get(at);
      if (found === undefined) break;
      names.unshift(found.title);
      at = found.parent;
    }
    return names.join(" / ");
  };

  const addedByBot = (bookmark: Bookmark) =>
    bookmark.addedBy._tag === "bot" && bookmark.addedBy.botId === botId;

  const asRead = (bookmark: Extract<Bookmark, { _tag: "link" }>): ReadBookmark => ({
    id: bookmark.id,
    title: bookmark.title,
    url: bookmark.url,
    folder: pathOf(bookmark.parent),
    addedByYou: addedByBot(bookmark),
  });

  return {
    /** Whether `id` is a folder, or a root. */
    isFolder: (id: BookmarkId) => ROOT_NAMES.has(id) || byId.get(id)?._tag === "folder",
    pathOf,
    /**
     * The bookmarks whose title, address or folders hold every word of
     * `query`, case and accents aside, in the library's order: at most
     * `limit`, and whether more matched.
     */
    search: (query: string, limit: number) => {
      const words = folded(query)
        .split(/\s+/)
        .filter((word) => word !== "");
      const found = library.bookmarks.flatMap((bookmark) => {
        if (bookmark._tag !== "link") return [];
        const read = asRead(bookmark);
        const text = folded(`${read.title} ${read.url} ${read.folder}`);
        return words.every((word) => text.includes(word)) ? [read] : [];
      });
      return { bookmarks: found.slice(0, limit), more: found.length > limit };
    },
    /** What `folder` holds, in its order. */
    folder: (folder: BookmarkId): ReadonlyArray<FolderItem> =>
      children(folder).map((bookmark) =>
        bookmark._tag === "folder"
          ? {
              kind: "folder",
              id: bookmark.id,
              title: bookmark.title,
              yours: bookmark.ownedBy === botId,
              holds: children(bookmark.id).length,
            }
          : {
              kind: "bookmark",
              id: bookmark.id,
              title: bookmark.title,
              url: bookmark.url,
              addedByYou: addedByBot(bookmark),
            },
      ),
  };
};
