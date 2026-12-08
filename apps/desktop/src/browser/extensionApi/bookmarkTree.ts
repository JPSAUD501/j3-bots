// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type Bookmark,
  BOOKMARKS_BAR,
  BookmarkId,
  type BookmarkLibrary,
  OTHER_BOOKMARKS,
} from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

// The server's bookmarks (decision 0113) as `chrome.bookmarks` gives them
// (**Read**, https://developer.chrome.com/docs/extensions/reference/api/bookmarks):
// a tree under a root, `0`, whose two folders are the bar, `1`, and the
// other bookmarks, `2`, as Chrome numbers its own, which extensions take
// for granted. Every other node keeps the server's id. Chrome's third
// folder, the mobile bookmarks, has no counterpart: the server keeps none.
// What changed between two libraries is told as Chrome's observers tell it.

/** The root's id, which has the two folders under it and is never changed. */
export const ROOT_ID = "0";
const BAR_ID = "1";
const OTHER_ID = "2";

/** A node as `chrome.bookmarks` answers it: `BookmarkTreeNode`. */
export interface ChromeBookmark {
  readonly id: string;
  readonly parentId?: string;
  readonly index?: number;
  readonly title: string;
  readonly url?: string;
  readonly dateAdded?: number;
  readonly folderType?: "bookmarks-bar" | "other";
  /** Kept on the server, the person's account, and in step across their devices. */
  readonly syncing: boolean;
  readonly children?: ReadonlyArray<ChromeBookmark>;
}

/** The two folders' names, in the browser's language, as Chrome names its own. */
export interface RootTitles {
  readonly bar: string;
  readonly other: string;
}

/** What one of Chrome's bookmark events tells: its name and its arguments. */
export interface BookmarkEvent {
  readonly name:
    | "bookmarks.onCreated"
    | "bookmarks.onRemoved"
    | "bookmarks.onChanged"
    | "bookmarks.onMoved";
  readonly args: ReadonlyArray<unknown>;
}

/** The Chrome id of the server's node `id`. */
export const chromeIdOf = (id: BookmarkId): string =>
  id === BOOKMARKS_BAR ? BAR_ID : id === OTHER_BOOKMARKS ? OTHER_ID : id;

const decodeId = Schema.decodeUnknownOption(BookmarkId);

/** The server's node a Chrome id names: one of its two folders, one of its own, or none (the root among them). */
export const serverIdOf = (id: string): BookmarkId | null => {
  if (id === BAR_ID) return BOOKMARKS_BAR;
  if (id === OTHER_ID) return OTHER_BOOKMARKS;
  if (id === ROOT_ID) return null;
  return Option.getOrNull(decodeId(id));
};

/** A library read as a tree: each node by its id, and each folder's own in their order. */
export interface Tree {
  readonly nodes: ReadonlyMap<BookmarkId, Bookmark>;
  readonly children: ReadonlyMap<BookmarkId, ReadonlyArray<BookmarkId>>;
}

export const treeOf = (library: BookmarkLibrary): Tree => {
  const nodes = new Map<BookmarkId, Bookmark>();
  const children = new Map<BookmarkId, Array<BookmarkId>>([
    [BOOKMARKS_BAR, []],
    [OTHER_BOOKMARKS, []],
  ]);
  for (const bookmark of library.bookmarks) {
    nodes.set(bookmark.id, bookmark);
    const siblings = children.get(bookmark.parent) ?? [];
    siblings.push(bookmark.id);
    children.set(bookmark.parent, siblings);
  }
  return { nodes, children };
};

/** Whether `id` is one of the two folders the server always has. */
export const isRoot = (id: BookmarkId): boolean => id === BOOKMARKS_BAR || id === OTHER_BOOKMARKS;

/** Whether `id` names a folder of `tree`: one of its own, or one of the two always there. */
export const isFolder = (tree: Tree, id: BookmarkId): boolean =>
  isRoot(id) || tree.nodes.get(id)?._tag === "folder";

/**
 * The node `id` as Chrome answers it, with what is under it when `deep`.
 * `null` for the root, which is `rootNode`'s.
 */
export const chromeNodeOf = (
  tree: Tree,
  titles: RootTitles,
  id: BookmarkId,
  deep: boolean,
): ChromeBookmark | null => {
  const under = () =>
    (tree.children.get(id) ?? []).flatMap((child) => {
      const node = chromeNodeOf(tree, titles, child, true);
      return node === null ? [] : [node];
    });
  if (isRoot(id)) {
    const bar = id === BOOKMARKS_BAR;
    return {
      id: chromeIdOf(id),
      parentId: ROOT_ID,
      index: bar ? 0 : 1,
      title: bar ? titles.bar : titles.other,
      folderType: bar ? "bookmarks-bar" : "other",
      syncing: true,
      ...(deep ? { children: under() } : {}),
    };
  }
  const bookmark = tree.nodes.get(id);
  if (bookmark === undefined) return null;
  const index = (tree.children.get(bookmark.parent) ?? []).indexOf(id);
  return {
    id: chromeIdOf(id),
    parentId: chromeIdOf(bookmark.parent),
    index,
    title: bookmark.title,
    ...(bookmark._tag === "link" ? { url: bookmark.url } : {}),
    dateAdded: DateTime.toEpochMillis(bookmark.addedAt),
    syncing: true,
    ...(bookmark._tag === "folder" && deep ? { children: under() } : {}),
  };
};

/** The root, with the two folders under it, and everything under them when `deep`. */
export const rootNode = (tree: Tree, titles: RootTitles, deep: boolean): ChromeBookmark => {
  const folders = [BOOKMARKS_BAR, OTHER_BOOKMARKS].flatMap((id) => {
    const node = chromeNodeOf(tree, titles, id, deep);
    return node === null ? [] : [node];
  });
  return { id: ROOT_ID, title: "", syncing: true, ...(deep ? { children: folders } : {}) };
};

/** What `bookmarks.search` is given: words to find, or a query of properties. */
export type BookmarkQuery =
  | string
  | {
      readonly query?: string | undefined;
      readonly url?: string | undefined;
      readonly title?: string | undefined;
    };

const wordsOf = (text: string) =>
  text
    .toLocaleLowerCase()
    .split(/\s+/)
    .filter((word) => word !== "");

/**
 * The nodes that `query` finds, in the tree's order, as Chromium's
 * `GetBookmarksMatchingProperties` finds them: every word in the title or
 * the address; the address and the title, when given, exactly. A folder
 * has no address, so an address finds none.
 */
export const searchTree = (tree: Tree, query: BookmarkQuery): ReadonlyArray<BookmarkId> => {
  const asked = typeof query === "string" ? { query } : query;
  const words = wordsOf(asked.query ?? "");
  const url = asked.url === undefined ? undefined : (URL.parse(asked.url)?.href ?? asked.url);
  const found: Array<BookmarkId> = [];
  const visit = (id: BookmarkId) => {
    for (const child of tree.children.get(id) ?? []) {
      const node = tree.nodes.get(child);
      if (node === undefined) continue;
      const address = node._tag === "link" ? node.url : "";
      const haystack = `${node.title} ${address}`.toLocaleLowerCase();
      if (
        words.every((word) => haystack.includes(word)) &&
        (asked.title === undefined || node.title === asked.title) &&
        (url === undefined || (node._tag === "link" && node.url === url))
      )
        found.push(child);
      visit(child);
    }
  };
  visit(BOOKMARKS_BAR);
  visit(OTHER_BOOKMARKS);
  return found;
};

/** The `count` bookmarks (never folders) added last, the latest first. */
export const recentOf = (tree: Tree, count: number): ReadonlyArray<BookmarkId> =>
  [...tree.nodes.values()]
    .filter((node) => node._tag === "link")
    .toSorted((a, b) => DateTime.toEpochMillis(b.addedAt) - DateTime.toEpochMillis(a.addedAt))
    .slice(0, count)
    .map((node) => node.id);

/** The nodes under `id`, deepest last, itself first. */
const subtreeOf = (tree: Tree, id: BookmarkId): ReadonlyArray<BookmarkId> => [
  id,
  ...(tree.children.get(id) ?? []).flatMap((child) => subtreeOf(tree, child)),
];

/** The positions in `order` of the longest run that keeps its order: what did not move. */
const steady = (order: ReadonlyArray<number>): ReadonlySet<number> => {
  // Patience sorting: `tails[k]` ends the best run of length k + 1 found so far.
  const tails: Array<number> = [];
  const before: Array<number> = Array.from({ length: order.length }, () => -1);
  for (let at = 0; at < order.length; at += 1) {
    const value = order[at] ?? 0;
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((order[tails[middle] ?? 0] ?? 0) < value) low = middle + 1;
      else high = middle;
    }
    if (low > 0) before[at] = tails[low - 1] ?? -1;
    tails[low] = at;
  }
  const kept = new Set<number>();
  for (let at = tails.at(-1) ?? -1; at >= 0; at = before[at] ?? -1) kept.add(at);
  return kept;
};

/**
 * What changed from `before` to `after`, as Chrome's observers tell it: a
 * folder removed is one `onRemoved`, with what was under it; each node
 * added is its own `onCreated`, a folder before what is in it; a node that
 * went to another folder, or out of order among the ones that stayed in its
 * folder, an `onMoved`; a new title or address an `onChanged`.
 */
export const changesOf = (before: Tree, after: Tree, titles: RootTitles): Array<BookmarkEvent> => {
  const events: Array<BookmarkEvent> = [];
  // Removed: only the top of each part removed.
  for (const [id, node] of before.nodes) {
    if (after.nodes.has(id)) continue;
    if (before.nodes.has(node.parent) && !after.nodes.has(node.parent)) continue;
    const removed = chromeNodeOf(before, titles, id, true);
    if (removed === null) continue;
    events.push({
      name: "bookmarks.onRemoved",
      args: [
        chromeIdOf(id),
        { parentId: chromeIdOf(node.parent), index: removed.index ?? 0, node: removed },
      ],
    });
  }
  // Created: in the tree's order, a folder before what it holds.
  for (const top of [BOOKMARKS_BAR, OTHER_BOOKMARKS])
    for (const id of subtreeOf(after, top)) {
      if (isRoot(id) || before.nodes.has(id)) continue;
      const created = chromeNodeOf(after, titles, id, false);
      if (created !== null)
        events.push({ name: "bookmarks.onCreated", args: [chromeIdOf(id), created] });
    }
  // Moved: to another folder, or out of order among those that stayed.
  const moved = new Set<BookmarkId>();
  for (const [parent, now] of after.children) {
    const stayed = now.filter((id) => before.nodes.get(id)?.parent === parent);
    const was = before.children.get(parent) ?? [];
    const order = stayed.map((id) => was.indexOf(id));
    const kept = steady(order);
    stayed.forEach((id, at) => {
      if (!kept.has(at)) moved.add(id);
    });
    for (const id of now) {
      const old = before.nodes.get(id);
      if (old !== undefined && old.parent !== parent) moved.add(id);
    }
  }
  for (const id of moved) {
    const old = before.nodes.get(id);
    const now = after.nodes.get(id);
    if (old === undefined || now === undefined) continue;
    events.push({
      name: "bookmarks.onMoved",
      args: [
        chromeIdOf(id),
        {
          parentId: chromeIdOf(now.parent),
          index: (after.children.get(now.parent) ?? []).indexOf(id),
          oldParentId: chromeIdOf(old.parent),
          oldIndex: (before.children.get(old.parent) ?? []).indexOf(id),
        },
      ],
    });
  }
  // Changed: a new title, or a new address.
  for (const [id, now] of after.nodes) {
    const old = before.nodes.get(id);
    if (old === undefined) continue;
    const url = now._tag === "link" ? now.url : undefined;
    const oldUrl = old._tag === "link" ? old.url : undefined;
    if (old.title === now.title && oldUrl === url) continue;
    events.push({
      name: "bookmarks.onChanged",
      args: [chromeIdOf(id), { title: now.title, ...(url === undefined ? {} : { url }) }],
    });
  }
  return events;
};
