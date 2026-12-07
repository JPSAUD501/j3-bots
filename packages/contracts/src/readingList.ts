// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The reading list (decision 0159): pages the person keeps to read later, as
 * in Chrome, read or not yet. The server keeps it, so every paired desktop
 * app shows the same list in its browser's side panel. Only the person adds
 * to it, marks and deletes; no bot tool touches it.
 */
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import { CommandId, MAX_ID_LENGTH } from "./base.ts";
import { BookmarkTitle, BookmarkUrl } from "./bookmark.ts";
import { CommandError } from "./errors.ts";

export const ReadingListEntryId = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(MAX_ID_LENGTH),
).pipe(Schema.brand("ReadingListEntryId"));
export type ReadingListEntryId = typeof ReadingListEntryId.Type;

/** The most pages the reading list keeps. */
export const MAX_READING_LIST = 1000;

/** A page on the reading list: its address, its title, and when it was read, if it was. */
export const ReadingListEntry = Schema.Struct({
  id: ReadingListEntryId,
  url: BookmarkUrl,
  /** The page's title as it was added; empty, and it shows its address. */
  title: BookmarkTitle,
  addedAt: Schema.DateTimeUtc,
  /** When it was marked read; `null` while it is still to read. */
  readAt: Schema.NullOr(Schema.DateTimeUtc),
});
export type ReadingListEntry = typeof ReadingListEntry.Type;

/** What `readingList.subscribe` sends: every page on the list, the last added first. */
export const ReadingList = Schema.Struct({ entries: Schema.Array(ReadingListEntry) });
export type ReadingList = typeof ReadingList.Type;

const command = { commandId: CommandId };

/**
 * The reading list. A client calls these only on a server whose roster
 * snapshot carries `readingList`. `NotFound("reading-list-entry")` names a
 * page that is not on it; `Conflict("reading-list-full")` once it holds
 * `MAX_READING_LIST`.
 */
export const ReadingListRpcs = RpcGroup.make(
  /** The list now, then the whole list again after each change, from whichever client. */
  Rpc.make("readingList.subscribe", { success: ReadingList, stream: true }),
  /**
   * Adds a page, first and to read. A page already on the list is that one,
   * to read again, under `title`, and first again. Answers it as saved.
   */
  Rpc.make("readingList.add", {
    payload: { ...command, url: BookmarkUrl, title: BookmarkTitle },
    success: ReadingListEntry,
    error: CommandError,
  }),
  /** Marks a page read, or to read again. */
  Rpc.make("readingList.mark", {
    payload: { ...command, entryId: ReadingListEntryId, read: Schema.Boolean },
    error: CommandError,
  }),
  /** Takes a page off the list. */
  Rpc.make("readingList.delete", {
    payload: { ...command, entryId: ReadingListEntryId },
    error: CommandError,
  }),
);
