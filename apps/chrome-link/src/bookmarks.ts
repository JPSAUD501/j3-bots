// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  BookmarkUrl,
  type BookmarkId,
  FolderTitle,
  type LinkedBookmarkChange,
  type LinkedBookmarks,
  MAX_BOOKMARK_TITLE_LENGTH,
  MAX_LINKED_BOOKMARKS,
} from "@j3-bots/contracts";
import * as Schema from "effect/Schema";

// The browser's bookmarks as the link keeps them in step with J3 Bots'
// (decision 0171): those under its bookmarks bar and its other bookmarks,
// read from `chrome.bookmarks`, and the server's changes made there.

/** A node of `chrome.bookmarks.getTree()`, as far as the link reads it. */
export interface ChromeBookmark {
  readonly id: string;
  readonly index?: number | undefined;
  readonly title: string;
  readonly url?: string | undefined;
  /** Since Chrome 134: which of the browser's own folders a root is. */
  readonly folderType?: string | undefined;
  readonly children?: ReadonlyArray<ChromeBookmark> | undefined;
}

/** What the link takes of `chrome.bookmarks`. */
export interface BookmarksApi {
  readonly tree: () => Promise<ReadonlyArray<ChromeBookmark>>;
  /** Where a node is now, or nothing for one the browser does not have. */
  readonly place: (
    id: string,
  ) => Promise<{ readonly parentId: string; readonly index: number } | undefined>;
  readonly create: (details: {
    readonly parentId: string;
    readonly index: number;
    readonly title: string;
    readonly url?: string;
  }) => Promise<string>;
  readonly update: (
    id: string,
    changes: { readonly title: string; readonly url?: string },
  ) => Promise<void>;
  readonly move: (
    id: string,
    to: { readonly parentId: string; readonly index: number },
  ) => Promise<void>;
  readonly removeTree: (id: string) => Promise<void>;
}

const isUrl = Schema.is(BookmarkUrl);
const isFolderTitle = Schema.is(FolderTitle);

/** A title as J3 Bots keeps it: trimmed, and no longer than it keeps one. */
const titleOf = (title: string) => title.trim().slice(0, MAX_BOOKMARK_TITLE_LENGTH).trim();

/** Which of J3 Bots' roots a root of the browser's stands for: its mobile and managed ones, none. */
const rootOf = (node: ChromeBookmark): "bar" | "other" | undefined => {
  if (node.folderType !== undefined)
    return node.folderType === "bookmarks-bar"
      ? "bar"
      : node.folderType === "other"
        ? "other"
        : undefined;
  // Before Chrome 134, the bar is always `1` and the other bookmarks `2`.
  return node.id === "1" ? "bar" : node.id === "2" ? "other" : undefined;
};

/**
 * The bookmarks the link keeps in step, from the browser's tree: every
 * bookmark of a web page and every folder with a name, with what it holds,
 * under the bar and the other bookmarks. Nothing when there are more than
 * `MAX_LINKED_BOOKMARKS`, or the browser has no bar or no other bookmarks.
 */
export const linkedBookmarksOf = (
  tree: ReadonlyArray<ChromeBookmark>,
): LinkedBookmarks | undefined => {
  const roots: { bar: Array<string>; other: Array<string> } = { bar: [], other: [] };
  const nodes: Array<LinkedBookmarks["nodes"][number]> = [];
  const visit = (parent: ChromeBookmark) => {
    for (const node of parent.children ?? []) {
      if (nodes.length > MAX_LINKED_BOOKMARKS) return;
      const placed = { id: node.id, parent: parent.id, index: node.index ?? 0 };
      const title = titleOf(node.title);
      if (node.url !== undefined) {
        if (isUrl(node.url)) nodes.push({ _tag: "link", ...placed, title, url: node.url });
      } else if (isFolderTitle(title)) {
        nodes.push({ _tag: "folder", ...placed, title });
        visit(node);
      }
    }
  };
  for (const top of tree)
    for (const root of top.children ?? []) {
      const kind = rootOf(root);
      if (kind === undefined || roots[kind].length >= 4) continue;
      roots[kind].push(root.id);
      visit(root);
    }
  if (roots.bar.length === 0 || roots.other.length === 0 || nodes.length > MAX_LINKED_BOOKMARKS)
    return undefined;
  return { roots, nodes };
};

/**
 * Makes the server's `changes` in order, each right after its anchor, in
 * the anchor's folder, or first in its folder with none. A change the
 * browser cannot make is passed over: the server learns what the browser
 * holds from its bookmarks after. Answers what it made, by ref.
 */
export const writeBookmarks = async (
  api: BookmarksApi,
  roots: LinkedBookmarks["roots"],
  changes: ReadonlyArray<LinkedBookmarkChange>,
): Promise<ReadonlyArray<{ readonly ref: BookmarkId; readonly id: string }>> => {
  const made = new Map<BookmarkId, string>();
  /** Where a node goes: `undefined` when its anchor or folder is not there. */
  const placeOf = async (
    change: Extract<LinkedBookmarkChange, { readonly _tag: "create" | "move" }>,
  ) => {
    const { after, parent } = change;
    if (after !== null) {
      const anchor = after._tag === "node" ? after.id : made.get(after.ref);
      const at = anchor === undefined ? undefined : await api.place(anchor);
      return at === undefined ? undefined : { parentId: at.parentId, index: at.index + 1 };
    }
    // A root's first: the first of the browser's folders for it.
    const parentId =
      parent._tag === "root"
        ? roots[parent.root][0]
        : parent._tag === "node"
          ? parent.id
          : made.get(parent.ref);
    return parentId === undefined ? undefined : { parentId, index: 0 };
  };
  for (const change of changes) {
    try {
      switch (change._tag) {
        case "create": {
          const at = await placeOf(change);
          if (at === undefined) break;
          const id = await api.create({
            ...at,
            title: change.title,
            ...(change.url === undefined ? {} : { url: change.url }),
          });
          made.set(change.ref, id);
          break;
        }
        case "move": {
          const at = await placeOf(change);
          if (at !== undefined) await api.move(change.id, at);
          break;
        }
        case "update":
          await api.update(change.id, {
            title: change.title,
            ...(change.url === undefined ? {} : { url: change.url }),
          });
          break;
        case "remove":
          await api.removeTree(change.id);
          break;
      }
    } catch {
      // Removed meanwhile, or a folder the browser keeps as it is: passed over.
    }
  }
  return [...made].map(([ref, id]) => ({ ref, id }));
};
