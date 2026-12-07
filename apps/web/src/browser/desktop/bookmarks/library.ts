// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BookmarksClient } from "@j3-bots/client-runtime";
import { useReadable } from "@j3-bots/client-runtime/react";
import {
  type Bookmark,
  type BookmarkId,
  type BookmarkLibrary,
  BookmarkUrl,
  BOOKMARKS_BAR,
  MAX_BOOKMARK_TITLE_LENGTH,
  OTHER_BOOKMARKS,
} from "@j3-bots/contracts";
import type { KeyWith } from "@j3-bots/i18n";
import * as Schema from "effect/Schema";
import { useMemo } from "react";

// The person's bookmarks as the desktop browser reads them: the server's
// library, the tree it makes, and the changes to it.

export type BookmarkLink = Extract<Bookmark, { readonly _tag: "link" }>;
type BookmarkFolder = Extract<Bookmark, { readonly _tag: "folder" }>;

/** The library once it loaded from a server that keeps bookmarks, and the client that changes it. */
export interface DesktopBookmarks {
  readonly library: BookmarkLibrary;
  readonly client: BookmarksClient;
}

/** The bookmarks `client` keeps; `null` while they load, and from a server that keeps none. */
export function useBookmarks(client: BookmarksClient): DesktopBookmarks | null {
  const supported = useReadable(client.supported);
  const state = useReadable(client.state);
  const library = supported && state._tag === "ready" ? state.value : null;
  return useMemo(() => (library === null ? null : { library, client }), [library, client]);
}

/** What a folder that always exists is called; `null` for any other. */
export const rootName = (id: BookmarkId): KeyWith | null =>
  id === BOOKMARKS_BAR
    ? "desktopBrowser.library.bar"
    : id === OTHER_BOOKMARKS
      ? "desktopBrowser.library.other"
      : null;

const ROOTS: ReadonlyArray<BookmarkId> = [BOOKMARKS_BAR, OTHER_BOOKMARKS];

/** What the folder `parent` holds, in its order. */
export const childrenOf = (library: BookmarkLibrary, parent: BookmarkId) =>
  library.bookmarks.filter((bookmark) => bookmark.parent === parent);

/** The bookmark for `url`, the first one in the library's order. */
export const bookmarkFor = (library: BookmarkLibrary, url: string): BookmarkLink | null =>
  library.bookmarks.find(
    (bookmark): bookmark is BookmarkLink => bookmark._tag === "link" && bookmark.url === url,
  ) ?? null;

/** Whether `id` is `folder`, or lies somewhere inside it. */
export const isWithin = (library: BookmarkLibrary, id: BookmarkId, folder: BookmarkId) => {
  const byId = new Map(library.bookmarks.map((bookmark) => [bookmark.id, bookmark]));
  for (let at: BookmarkId | undefined = id; at !== undefined; at = byId.get(at)?.parent) {
    if (at === folder) return true;
  }
  return false;
};

/** A folder a bookmark can go to, as a list of them shows it: indented by how deep it lies. */
export interface FolderChoice {
  readonly id: BookmarkId;
  /** `null` for a root, which `rootName` names. */
  readonly folder: BookmarkFolder | null;
  readonly depth: number;
}

/** Every folder, the roots first, each followed by its own, but `leaving` and what lies in it. */
export const folderChoices = (
  library: BookmarkLibrary,
  leaving: BookmarkId | null = null,
): ReadonlyArray<FolderChoice> => {
  const choices: Array<FolderChoice> = [];
  const walk = (parent: BookmarkId, depth: number) => {
    for (const child of childrenOf(library, parent)) {
      if (child._tag !== "folder" || child.id === leaving) continue;
      choices.push({ id: child.id, folder: child, depth });
      walk(child.id, depth + 1);
    }
  };
  for (const root of ROOTS) {
    choices.push({ id: root, folder: null, depth: 0 });
    walk(root, 1);
  }
  return choices;
};

const isBookmarkUrl = Schema.is(BookmarkUrl);

/** Whether a page at `url` can be bookmarked: a web page, as the server keeps them. */
export const canBookmark = (url: string) => isBookmarkUrl(url);

/** A page's title as a bookmark keeps it. */
export const bookmarkTitle = (title: string) => title.trim().slice(0, MAX_BOOKMARK_TITLE_LENGTH);

/** A page "Bookmark all tabs" keeps, its title as a bookmark keeps it. */
export interface PageToBookmark {
  readonly title: string;
  readonly url: string;
}

/**
 * The pages of `tabs`, in their order, as "Bookmark all tabs" keeps them: each
 * page a bookmark can hold, once, however many tabs show it.
 */
export const pagesToBookmark = (
  tabs: ReadonlyArray<PageToBookmark>,
): ReadonlyArray<PageToBookmark> => {
  const seen = new Set<string>();
  return tabs.flatMap((tab) => {
    if (!canBookmark(tab.url) || seen.has(tab.url)) return [];
    seen.add(tab.url);
    return [{ title: bookmarkTitle(tab.title), url: tab.url }];
  });
};

/** The bookmarks whose title or address holds every word of `query`, case and accents aside. */
export const searchBookmarks = (
  library: BookmarkLibrary,
  query: string,
): ReadonlyArray<BookmarkLink> => {
  const folded = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase();
  const words = folded(query)
    .split(/\s+/)
    .filter((word) => word !== "");
  if (words.length === 0) return [];
  return library.bookmarks.filter(
    (bookmark): bookmark is BookmarkLink =>
      bookmark._tag === "link" &&
      words.every((word) => folded(`${bookmark.title} ${bookmark.url}`).includes(word)),
  );
};
