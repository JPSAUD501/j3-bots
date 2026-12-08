// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics globalTimers:off -- the runtime answers an extension's call outside any Effect program: a change waits a while for the library that has it.
import {
  BOOKMARKS_BAR,
  type BookmarkId,
  BookmarkUrl,
  type CommandError,
  MAX_BOOKMARK_TITLE_LENGTH,
  OTHER_BOOKMARKS,
} from "@j3-bots/contracts";
import * as Schema from "effect/Schema";
import type { BookmarkAnswer, ServerBookmarks } from "../serverBookmarks.ts";
import {
  type BookmarkQuery,
  changesOf,
  chromeNodeOf,
  isFolder,
  isRoot,
  recentOf,
  rootNode,
  ROOT_ID,
  type RootTitles,
  searchTree,
  serverIdOf,
  type Tree,
  treeOf,
} from "./bookmarkTree.ts";
import { refuse, type Router } from "./router.ts";

// `chrome.bookmarks` over the person's bookmarks, which the server keeps
// (decision 0113; `serverBookmarks.ts`). An extension's change is the
// person's, as one from the bookmarks page is, and goes to the server; the
// tree an extension reads is the library the server sent last. A change
// answers once that library has it, so what the extension reads next shows
// it, as Chrome's does. Every change, whoever made it, on any of the
// person's devices or by a bot, is told as Chrome's events are. Checks and
// messages are Chromium's (**Read** at 152cb858,
// `chrome/browser/extensions/api/bookmarks/bookmarks_api.cc` and
// `bookmarks_error_constants.cc`).

const NO_NODE = "Can't find bookmark for id.";
const NO_PARENT = "Can't find parent bookmark for id.";
const FOLDER_NOT_EMPTY = "Can't remove non-empty folder (use recursive to force).";
const INVALID_ID = "Bookmark id is invalid.";
const INVALID_INDEX = "Index out of bounds.";
const INVALID_PARENT = "Parameter 'parentId' does not specify a folder.";
const INVALID_URL = "Invalid URL.";
const MODIFY_SPECIAL = "Can't modify the root bookmark folders.";
const SET_URL_OF_FOLDER = "Can't set URL of a bookmark folder.";
const INVALID_MOVE = "Can't move a folder to itself or its descendant.";
/** The server keeps no folder without a name, where Chrome does: J3's own message. */
const FOLDER_NEEDS_TITLE = "A bookmark folder needs a title.";
const UNAVAILABLE = "The bookmarks are not available: the browser is not connected to its server.";
const FULL = "No more bookmarks can be added.";

/** How long a change waits for the library that has it, once the server took it. */
const SETTLE_MS = 5_000;

const opt = Schema.optional;
const Id = Schema.String;
const isUrl = Schema.is(BookmarkUrl);

const Query = Schema.Union([
  Schema.String,
  Schema.Struct({ query: opt(Schema.String), url: opt(Schema.String), title: opt(Schema.String) }),
]);
const CreateDetails = Schema.Struct({
  parentId: opt(Id),
  index: opt(Schema.Int),
  title: opt(Schema.String),
  url: opt(Schema.String),
});
const Destination = Schema.Struct({ parentId: opt(Id), index: opt(Schema.Int) });
const Changes = Schema.Struct({ title: opt(Schema.String), url: opt(Schema.String) });

/** A title as the server keeps one: trimmed, at most its length. */
const titleOf = (title: string | undefined) =>
  (title ?? "").trim().slice(0, MAX_BOOKMARK_TITLE_LENGTH).trim();

/** An address as Chrome takes one, if the server keeps it: a web page's, `http:` or `https:`. */
const urlOf = (url: string) => {
  const parsed = URL.parse(url.trim());
  if (parsed === null) refuse(INVALID_URL);
  if (!isUrl(parsed.href)) refuse(INVALID_URL);
  return parsed.href;
};

export const makeBookmarksApi = (options: {
  readonly router: Router;
  readonly bookmarks: ServerBookmarks;
  /** The two folders' names, in the browser's language. */
  readonly titles: () => RootTitles;
}) => {
  const { router, bookmarks } = options;
  const permission = "bookmarks";

  /** The tree an extension reads: the server's last library. */
  const current = (): Tree => {
    const library = bookmarks.library();
    if (library === null) refuse(UNAVAILABLE);
    return treeOf(library);
  };
  /** The node `id` names, which must be there: the root is `null`. */
  const nodeIdOf = (tree: Tree, id: string): BookmarkId | null => {
    if (id === ROOT_ID) return null;
    const server = serverIdOf(id);
    if (server === null) refuse(INVALID_ID);
    if (!isRoot(server) && !tree.nodes.has(server)) refuse(NO_NODE);
    return server;
  };
  /** A node that may be changed: none of the three Chrome keeps fixed. */
  const changeable = (tree: Tree, id: string): BookmarkId => {
    const server = nodeIdOf(tree, id);
    if (server === null || isRoot(server)) refuse(MODIFY_SPECIAL);
    return server;
  };
  const nodes = (tree: Tree, ids: ReadonlyArray<BookmarkId>, deep: boolean) =>
    ids.flatMap((id) => {
      const node = chromeNodeOf(tree, options.titles(), id, deep);
      return node === null ? [] : [node];
    });

  /** Waits for the library that `has`, the server's answer `answer` done, or fails as Chrome's would. */
  const settled = async <A>(
    answer: Promise<BookmarkAnswer<A>>,
    has: (tree: Tree, value: A) => boolean,
  ): Promise<A> => {
    const answered = await answer;
    if (answered._tag === "unreachable") refuse(UNAVAILABLE);
    if (answered._tag === "refused") refuse(messageOf(answered.error));
    const { value } = answered;
    const now = bookmarks.library();
    if (now !== null && has(treeOf(now), value)) return value;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(done, SETTLE_MS);
      const stop = bookmarks.watch((library) => {
        if (has(treeOf(library), value)) done();
      });
      function done() {
        clearTimeout(timer);
        stop();
        resolve();
      }
    });
    return value;
  };

  router.handle("bookmarks.get", {
    permission,
    args: Schema.Tuple([Schema.Union([Id, Schema.NonEmptyArray(Id)])]),
    run: (_caller, [asked]) => {
      const tree = current();
      return (typeof asked === "string" ? [asked] : asked).map((id) => {
        const node = nodeIdOf(tree, id);
        return node === null
          ? rootNode(tree, options.titles(), false)
          : chromeNodeOf(tree, options.titles(), node, false);
      });
    },
  });
  router.handle("bookmarks.getChildren", {
    permission,
    args: Schema.Tuple([Id]),
    run: (_caller, [id]) => {
      const tree = current();
      const node = nodeIdOf(tree, id);
      if (node === null) return nodes(tree, [BOOKMARKS_BAR, OTHER_BOOKMARKS], false);
      return nodes(tree, tree.children.get(node) ?? [], false);
    },
  });
  router.handle("bookmarks.getTree", {
    permission,
    args: Schema.Tuple([]),
    run: () => [rootNode(current(), options.titles(), true)],
  });
  router.handle("bookmarks.getSubTree", {
    permission,
    args: Schema.Tuple([Id]),
    run: (_caller, [id]) => {
      const tree = current();
      const node = nodeIdOf(tree, id);
      return node === null ? [rootNode(tree, options.titles(), true)] : nodes(tree, [node], true);
    },
  });
  router.handle("bookmarks.getRecent", {
    permission,
    args: Schema.Tuple([Schema.Int]),
    run: (_caller, [count]) => {
      if (count < 1) refuse("numberOfItems cannot be less than 1.");
      const tree = current();
      return nodes(tree, recentOf(tree, count), false);
    },
  });
  router.handle("bookmarks.search", {
    permission,
    args: Schema.Tuple([Query]),
    run: (_caller, [query]) => {
      const tree = current();
      const asked: BookmarkQuery = query;
      return nodes(tree, searchTree(tree, asked), false);
    },
  });

  router.handle("bookmarks.create", {
    permission,
    args: Schema.Tuple([CreateDetails]),
    run: async (_caller, [details]) => {
      const tree = current();
      const parent =
        details.parentId === undefined ? OTHER_BOOKMARKS : nodeIdOf(tree, details.parentId);
      if (parent === null) refuse(MODIFY_SPECIAL);
      if (!isFolder(tree, parent)) refuse(INVALID_PARENT);
      const size = (tree.children.get(parent) ?? []).length;
      if (details.index !== undefined && (details.index < 0 || details.index > size))
        refuse(INVALID_INDEX);
      const title = titleOf(details.title);
      const url = details.url === undefined || details.url === "" ? null : urlOf(details.url);
      if (url === null && title === "") refuse(FOLDER_NEEDS_TITLE);
      const made = await settled(
        bookmarks.add(
          parent,
          url === null ? { _tag: "folder", title } : { _tag: "link", title, url },
          details.index,
        ),
        (now, bookmark) => now.nodes.has(bookmark.id),
      );
      return chromeNodeOf(current(), options.titles(), made.id, false);
    },
  });
  router.handle("bookmarks.move", {
    permission,
    args: Schema.Tuple([Id, Destination]),
    run: async (_caller, [id, destination]) => {
      const tree = current();
      const node = changeable(tree, id);
      const was = tree.nodes.get(node);
      if (was === undefined) refuse(NO_NODE);
      const parent =
        destination.parentId === undefined ? was.parent : nodeIdOf(tree, destination.parentId);
      if (parent === null) refuse(MODIFY_SPECIAL);
      if (!isRoot(parent) && !tree.nodes.has(parent)) refuse(NO_PARENT);
      if (!isFolder(tree, parent)) refuse(INVALID_PARENT);
      // A folder never goes into itself, or into one of its own.
      for (
        let at: BookmarkId | undefined = parent;
        at !== undefined;
        at = tree.nodes.get(at)?.parent
      )
        if (at === node) refuse(INVALID_MOVE);
      const siblings = tree.children.get(parent) ?? [];
      const oldIndex = siblings.indexOf(node);
      const index = destination.index ?? (oldIndex >= 0 ? oldIndex : siblings.length);
      if (index < 0 || index > siblings.length) refuse(INVALID_INDEX);
      // Chrome counts the index with the node still where it was; the server, without it.
      const to = oldIndex >= 0 && index > oldIndex ? index - 1 : index;
      await settled(bookmarks.move(node, parent, to), (now) => {
        const moved = now.nodes.get(node);
        return moved?.parent === parent && (now.children.get(parent) ?? []).indexOf(node) === to;
      });
      return chromeNodeOf(current(), options.titles(), node, false);
    },
  });
  router.handle("bookmarks.update", {
    permission,
    args: Schema.Tuple([Id, Changes]),
    run: async (_caller, [id, changes]) => {
      const tree = current();
      const node = changeable(tree, id);
      const was = tree.nodes.get(node);
      if (was === undefined) refuse(NO_NODE);
      if (was._tag === "folder" && changes.url !== undefined) refuse(SET_URL_OF_FOLDER);
      const url = changes.url === undefined || changes.url === "" ? undefined : urlOf(changes.url);
      const title = changes.title === undefined ? was.title : titleOf(changes.title);
      if (was._tag === "folder" && title === "") refuse(FOLDER_NEEDS_TITLE);
      await settled(bookmarks.edit(node, title, url), (now) => {
        const edited = now.nodes.get(node);
        return (
          edited !== undefined &&
          edited.title === title &&
          (url === undefined || (edited._tag === "link" && edited.url === url))
        );
      });
      return chromeNodeOf(current(), options.titles(), node, false);
    },
  });
  const remove = (recursive: boolean) => async (id: string) => {
    const tree = current();
    const node = changeable(tree, id);
    if (!recursive && (tree.children.get(node) ?? []).length > 0) refuse(FOLDER_NOT_EMPTY);
    await settled(bookmarks.remove(node), (now) => !now.nodes.has(node));
  };
  router.handle("bookmarks.remove", {
    permission,
    args: Schema.Tuple([Id]),
    run: (_caller, [id]) => remove(false)(id),
  });
  router.handle("bookmarks.removeTree", {
    permission,
    args: Schema.Tuple([Id]),
    run: (_caller, [id]) => remove(true)(id),
  });

  // Every change, whoever made it, as Chrome's observers tell it. A library missed while the
  // socket was down is told against the last one heard.
  let heard: Tree | null = null;
  const library = bookmarks.library();
  if (library !== null) heard = treeOf(library);
  bookmarks.watch((next) => {
    const tree = treeOf(next);
    if (heard !== null)
      for (const event of changesOf(heard, tree, options.titles()))
        router.emit(event.name, () => event.args);
    heard = tree;
  });
};

/** Chrome's message for a change the server refused. */
const messageOf = (error: CommandError) => {
  switch (error._tag) {
    case "NotFound":
      return NO_NODE;
    case "Conflict":
      return error.reason === "bookmarks-full" ? FULL : MODIFY_SPECIAL;
    case "Invalid":
      return INVALID_PARENT;
  }
};
