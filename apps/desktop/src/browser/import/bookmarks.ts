// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type ImportBookmarkRoot,
  type ImportedBookmark,
  MAX_IMPORTED_BOOKMARKS,
} from "@j3-bots/desktop-bridge/browserImport";

// Another browser's bookmarks, as a tree each reader builds from its own
// files, laid out flat in the order the page adds them to the server: every
// folder before what it holds.

export type BookmarkNode =
  | { readonly _tag: "link"; readonly title: string; readonly url: string }
  | {
      readonly _tag: "folder";
      readonly title: string;
      readonly children: ReadonlyArray<BookmarkNode>;
    };

const MAX_TITLE = 300;
const MAX_URL = 4096;

/** Whether `url` is a web page a bookmark can hold: J3 Bots keeps no other. */
const isWebPage = (url: string): boolean => {
  if (url.length > MAX_URL || url.trim() !== url) return false;
  const parsed = URL.parse(url);
  return parsed !== null && (parsed.protocol === "http:" || parsed.protocol === "https:");
};

const titleOf = (title: string) => title.trim().slice(0, MAX_TITLE);

/**
 * The bookmarks under each root, flat, each folder before what it holds and
 * each node after the ones before it in its folder. A bookmark that is not a
 * web page (`javascript:`, `place:`, `file:`) is left out; past
 * `MAX_IMPORTED_BOOKMARKS` nothing more is taken.
 */
export const flattenBookmarks = (
  roots: ReadonlyArray<readonly [ImportBookmarkRoot, ReadonlyArray<BookmarkNode>]>,
): ReadonlyArray<ImportedBookmark> => {
  const flat: Array<ImportedBookmark> = [];
  const visit = (nodes: ReadonlyArray<BookmarkNode>, parent: ImportBookmarkRoot | number) => {
    for (const node of nodes) {
      if (flat.length >= MAX_IMPORTED_BOOKMARKS) return;
      if (node._tag === "link") {
        if (isWebPage(node.url)) {
          flat.push({ _tag: "link", title: titleOf(node.title), url: node.url, parent });
        }
        continue;
      }
      const index = flat.length;
      flat.push({ _tag: "folder", title: titleOf(node.title), parent });
      visit(node.children, index);
    }
  };
  for (const [root, nodes] of roots) visit(nodes, root);
  return flat;
};

/** How many bookmarks, folders aside, `flat` holds. */
export const linkCount = (flat: ReadonlyArray<ImportedBookmark>): number =>
  flat.filter((bookmark) => bookmark._tag === "link").length;
