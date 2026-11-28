// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Bookmarks (decision 0112). The person's bookmarks are the server's, so
 * every paired client lists the same ones and a bot can use them: the
 * desktop app's star, bar and manager, the viewers of the server's tabs,
 * and the bots' `browser_bookmarks`. Two folders always exist, the bar and
 * the other bookmarks, and every bookmark sits in one of them or in a folder
 * under them. A bot reads them all, and adds only into a folder of its own,
 * which the server makes under the other bookmarks; it never changes or
 * deletes one. The person may do anything with any of them, the bots'
 * folders included.
 */
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import { BotId, CommandId, MAX_ID_LENGTH, NonNegativeInt } from "./base.ts";
import { CommandError } from "./errors.ts";
import { parseUrl } from "./link.ts";

export const BookmarkId = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(MAX_ID_LENGTH),
).pipe(Schema.brand("BookmarkId"));
export type BookmarkId = typeof BookmarkId.Type;

/** The folder the bookmarks bar shows. It is never moved, renamed or deleted. */
export const BOOKMARKS_BAR = BookmarkId.make("bookmarks_bar");
/** The folder of every bookmark not on the bar, the bots' folders among them. */
export const OTHER_BOOKMARKS = BookmarkId.make("bookmarks_other");

/** Whether `id` is one of the two folders that always exist. */
export const isBookmarkRoot = (id: BookmarkId) => id === BOOKMARKS_BAR || id === OTHER_BOOKMARKS;

/** The most bookmarks and folders the server keeps, the two roots aside. */
export const MAX_BOOKMARKS = 5000;
export const MAX_BOOKMARK_TITLE_LENGTH = 300;
export const MAX_BOOKMARK_URL_LENGTH = 4096;

/** A bookmark's or a folder's name. A bookmark may have none: it shows its address. */
export const BookmarkTitle = Schema.Trim.check(Schema.isMaxLength(MAX_BOOKMARK_TITLE_LENGTH));

/** A folder's name: never empty. */
export const FolderTitle = BookmarkTitle.check(Schema.isMinLength(1));

/** A bookmark's address: a web page, `http:` or `https:`, as a browser opens it. */
export const BookmarkUrl = Schema.String.check(
  Schema.isTrimmed(),
  Schema.isMaxLength(MAX_BOOKMARK_URL_LENGTH),
  Schema.makeFilter(
    (url: string) =>
      Option.exists(
        parseUrl(url),
        (parsed) => parsed.protocol === "http:" || parsed.protocol === "https:",
      ) || "an http or https address",
  ),
);

/** Who added a bookmark or a folder: the person, or a bot, `null` once the bot was deleted. */
export const BookmarkMaker = Schema.Union([
  Schema.TaggedStruct("person", {}),
  Schema.TaggedStruct("bot", { botId: Schema.NullOr(BotId) }),
]);
export type BookmarkMaker = typeof BookmarkMaker.Type;

const placed = {
  id: BookmarkId,
  /** The folder it is in: a root, or a folder. */
  parent: BookmarkId,
  addedBy: BookmarkMaker,
  addedAt: Schema.DateTimeUtc,
};

/** A bookmark, or a folder of them. */
export const Bookmark = Schema.Union([
  Schema.TaggedStruct("link", { ...placed, title: BookmarkTitle, url: BookmarkUrl }),
  Schema.TaggedStruct("folder", {
    ...placed,
    title: FolderTitle,
    /**
     * The bot whose own folder this is: the one folder it adds to. `null`
     * for the person's folders, and for a bot's once the bot was deleted.
     */
    ownedBy: Schema.NullOr(BotId),
  }),
]);
export type Bookmark = typeof Bookmark.Type;

/**
 * What `bookmarks.subscribe` sends: every bookmark and folder but the two
 * roots, each folder's own in their order. A client builds the tree from
 * `parent`.
 */
export const BookmarkLibrary = Schema.Struct({ bookmarks: Schema.Array(Bookmark) });
export type BookmarkLibrary = typeof BookmarkLibrary.Type;

/** What `bookmark.add` adds: a bookmark, or an empty folder. */
export const NewBookmark = Schema.Union([
  Schema.TaggedStruct("link", { title: BookmarkTitle, url: BookmarkUrl }),
  Schema.TaggedStruct("folder", { title: FolderTitle }),
]);
export type NewBookmark = typeof NewBookmark.Type;

const command = { commandId: CommandId };

/** Where in a folder: its place among the folder's own, `0` first. Past the last, it goes last. */
const index = NonNegativeInt;

/**
 * The person's bookmarks. A client calls these only on a server whose roster
 * snapshot carries `bookmarks`. `NotFound("bookmark")` names a bookmark or a
 * folder that is not there; `Invalid("bookmark")` a change a tree cannot
 * take: into a bookmark rather than a folder, a folder into itself or one of
 * its own, a root moved, renamed or deleted, a folder given an address.
 * `Conflict("bookmarks-full")` once the server keeps `MAX_BOOKMARKS`.
 */
export const BookmarkRpcs = RpcGroup.make(
  /** The library now, then the whole library again after each change, whoever made it. */
  Rpc.make("bookmarks.subscribe", { success: BookmarkLibrary, stream: true }),
  /** Adds a bookmark or a folder to `parent`, at `index`, or last. Answers it as saved. */
  Rpc.make("bookmark.add", {
    payload: {
      ...command,
      parent: BookmarkId,
      index: Schema.optionalKey(index),
      bookmark: NewBookmark,
    },
    success: Bookmark,
    error: CommandError,
  }),
  /** Renames a bookmark or a folder, and gives a bookmark `url`. Answers it as saved. */
  Rpc.make("bookmark.edit", {
    payload: {
      ...command,
      bookmarkId: BookmarkId,
      title: BookmarkTitle,
      url: Schema.optionalKey(BookmarkUrl),
    },
    success: Bookmark,
    error: CommandError,
  }),
  /** Moves a bookmark or a folder, with what it holds, to `parent` at `index`. */
  Rpc.make("bookmark.move", {
    payload: { ...command, bookmarkId: BookmarkId, parent: BookmarkId, index },
    error: CommandError,
  }),
  /** Deletes a bookmark, or a folder and everything in it. */
  Rpc.make("bookmark.delete", {
    payload: { ...command, bookmarkId: BookmarkId },
    error: CommandError,
  }),
);
