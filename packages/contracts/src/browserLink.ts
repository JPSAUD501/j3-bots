// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import { DeviceId, NonNegativeInt, PositiveInt } from "./base.ts";
import { BookmarkId, BookmarkTitle, BookmarkUrl, FolderTitle } from "./bookmark.ts";
import { BrowserSite } from "./browser.ts";
import { BrowserCookie, BrowserCookieChanges, BrowserHostError } from "./browserHost.ts";

// The sign-in link protocol (decision 0141): what the J3 Bots server asks of
// a browser the person linked, such as their own Chrome, Edge or Brave, to
// keep the sign-ins of the sites they chose in step with J3 Bots' own. It
// is a host of the shared sign-ins with no tabs: it reads and writes cookies
// and reports the cookies its sites change, of the sites it covers alone.
// The desktop app speaks it for the browser on its computer, over its own
// link to the server, and relays each call to the browser's extension. The
// server is the caller.

/** Bumped when a change would break a link and a server built a version apart. */
export const BROWSER_LINK_PROTOCOL_VERSION = 1;

/** The most sites one linked browser shares. */
export const MAX_LINKED_SITES = 500;

/**
 * The sites a linked browser covers, each a registrable domain by the whole
 * Public Suffix List, its private names included: `example.co.uk`, and
 * `myapp.vercel.app` rather than all of `vercel.app`. Never an address or
 * `localhost`. Only cookies of one of them cross the link, either way: a
 * cookie whose own domain is of one, and, for a partitioned cookie, whose
 * partition's top-level site is too. The server never reads a cookie missing
 * there as one removed, nor writes one there, of any other site.
 */
export const BrowserLinkScope = Schema.Array(BrowserSite).check(
  Schema.isMaxLength(MAX_LINKED_SITES),
);
export type BrowserLinkScope = typeof BrowserLinkScope.Type;

/** An id a linked browser mints: a store of its, or a run of it. */
const LinkId = Schema.String.check(Schema.isMinLength(16), Schema.isMaxLength(200));

/**
 * What the server learns of a linked browser before it syncs anything. The
 * sites it shares come first on `link.events`, so they are never older than
 * the events that follow.
 */
export const BrowserLinkHello = Schema.Struct({
  protocol: PositiveInt,
  /** The desktop that relays the link: the device whose token dialed it. */
  device: DeviceId,
  /**
   * Names the browser's cookie store as the link sees it, as a page host's
   * `cookieStore` does: the same for as long as the store keeps the shared
   * sites' cookies, another once the person cleared them in that browser.
   */
  cookieStore: LinkId,
  /** Names this run of the browser, as a page host's `browserRun` does. */
  browserRun: LinkId,
  /**
   * The link's own id, the same until the person unlinks the browser. Only a
   * link that can keep the browser's bookmarks in step names it, and the
   * server calls `bookmarks.events` and `bookmarks.write` only on one that
   * does (decision 0171).
   */
  link: Schema.optionalKey(LinkId),
});
export type BrowserLinkHello = typeof BrowserLinkHello.Type;

/**
 * What a linked browser tells the server, as it happens:
 *
 * - `cookies.changed`: cookies of its sites changed there, never the
 *   server's own writes (`cookies.write`) coming back.
 * - `scope.changed`: the person shared a site more, or one less. The first
 *   event of `link.events` is always one, with the sites it shares as the
 *   call starts: every event after it is one the server hears.
 */
export const BrowserLinkEvent = Schema.Union([
  Schema.Struct({ type: Schema.Literal("cookies.changed"), changes: BrowserCookieChanges }),
  Schema.Struct({ type: Schema.Literal("scope.changed"), scope: BrowserLinkScope }),
]);
export type BrowserLinkEvent = typeof BrowserLinkEvent.Type;

/** A bookmark's or a folder's id in the linked browser, as the browser gives it. */
export const LinkedBookmarkId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64));
export type LinkedBookmarkId = typeof LinkedBookmarkId.Type;

/** The most bookmarks and folders a linked browser keeps in step: past it, it keeps none. */
export const MAX_LINKED_BOOKMARKS = 20_000;

const placed = {
  id: LinkedBookmarkId,
  /** The folder it is in: one of `roots`, or a folder of `nodes`. */
  parent: LinkedBookmarkId,
  /** Its place in that folder, as the browser counts it, with what the link leaves out. */
  index: NonNegativeInt,
};

/**
 * A linked browser's bookmarks under its bookmarks bar and its other
 * bookmarks (decision 0171), which stand for J3 Bots' two roots. A browser
 * that keeps them for an account and for the computer apart has two folders
 * of each; their bookmarks follow one another, in the order given. Only what
 * J3 Bots can hold is here: a bookmark of a web page, and a folder with a
 * name, with what it holds. Its other bookmarks, such as a `javascript:` one,
 * stay in the browser as they are.
 */
export const LinkedBookmarks = Schema.Struct({
  roots: Schema.Struct({
    bar: Schema.Array(LinkedBookmarkId).check(Schema.isMinLength(1), Schema.isMaxLength(4)),
    other: Schema.Array(LinkedBookmarkId).check(Schema.isMinLength(1), Schema.isMaxLength(4)),
  }),
  nodes: Schema.Array(
    Schema.Union([
      Schema.TaggedStruct("link", { ...placed, title: BookmarkTitle, url: BookmarkUrl }),
      Schema.TaggedStruct("folder", { ...placed, title: FolderTitle }),
    ]),
  ).check(Schema.isMaxLength(MAX_LINKED_BOOKMARKS)),
});
export type LinkedBookmarks = typeof LinkedBookmarks.Type;

/**
 * What `bookmarks.events` tells: the browser's bookmarks, first as they are
 * and then after each change, or `off` while the person does not keep them
 * in step with J3 Bots. A browser whose bookmarks are not read yet tells
 * nothing until they are.
 */
export const LinkedBookmarksEvent = Schema.Union([
  Schema.TaggedStruct("bookmarks", { bookmarks: LinkedBookmarks }),
  Schema.TaggedStruct("off", {}),
]);
export type LinkedBookmarksEvent = typeof LinkedBookmarksEvent.Type;

/** A folder of the browser's to put something in: a root, one it has, or one made earlier in the same write. */
export const LinkedBookmarkFolder = Schema.Union([
  Schema.TaggedStruct("root", { root: Schema.Literals(["bar", "other"]) }),
  Schema.TaggedStruct("node", { id: LinkedBookmarkId }),
  Schema.TaggedStruct("made", { ref: BookmarkId }),
]);
export type LinkedBookmarkFolder = typeof LinkedBookmarkFolder.Type;

/** What goes right before: a node the browser has, one made earlier in the same write, or none, for first. */
export const LinkedBookmarkAnchor = Schema.NullOr(
  Schema.Union([
    Schema.TaggedStruct("node", { id: LinkedBookmarkId }),
    Schema.TaggedStruct("made", { ref: BookmarkId }),
  ]),
);
export type LinkedBookmarkAnchor = typeof LinkedBookmarkAnchor.Type;

/**
 * A change to a linked browser's bookmarks. A node goes right after its
 * anchor, in the anchor's folder, or first in `parent` with none: the
 * browser places it among what the link leaves out. `ref` is the J3 Bots
 * bookmark a node is made for, which `made` names back.
 */
export const LinkedBookmarkChange = Schema.Union([
  Schema.TaggedStruct("create", {
    ref: BookmarkId,
    parent: LinkedBookmarkFolder,
    after: LinkedBookmarkAnchor,
    title: BookmarkTitle,
    /** A bookmark's address; a folder has none. */
    url: Schema.optionalKey(BookmarkUrl),
  }),
  Schema.TaggedStruct("update", {
    id: LinkedBookmarkId,
    title: BookmarkTitle,
    url: Schema.optionalKey(BookmarkUrl),
  }),
  Schema.TaggedStruct("move", {
    id: LinkedBookmarkId,
    parent: LinkedBookmarkFolder,
    after: LinkedBookmarkAnchor,
  }),
  /** Removes a bookmark, or a folder and everything in it. */
  Schema.TaggedStruct("remove", { id: LinkedBookmarkId }),
]);
export type LinkedBookmarkChange = typeof LinkedBookmarkChange.Type;

/**
 * What a write did: the nodes it made, by their ref, and the browser's
 * bookmarks after it. A change the browser could not make, as one to a node
 * the person removed meanwhile, is passed over; the bookmarks after it say
 * what the browser holds.
 */
export const LinkedBookmarksWritten = Schema.Struct({
  made: Schema.Array(Schema.Struct({ ref: BookmarkId, id: LinkedBookmarkId })),
  bookmarks: LinkedBookmarks,
});
export type LinkedBookmarksWritten = typeof LinkedBookmarksWritten.Type;

/** The calls the server makes on a linked browser. Each fails only with a `BrowserHostError`. */
export const BrowserLinkRpcs = RpcGroup.make(
  /** Who the link is. Asked first, once per connection. */
  Rpc.make("link.hello", { success: BrowserLinkHello, error: BrowserHostError }),
  /**
   * The link's events, from the call on, until the connection ends: first
   * the sites it shares then, as a `scope.changed`, which the server syncs
   * nothing before.
   */
  Rpc.make("link.events", { success: BrowserLinkEvent, error: BrowserHostError, stream: true }),
  /**
   * Every cookie of the sites it covers, and those sites as it read them: a
   * site the person stopped sharing since the server last heard is not in
   * `scope`, and its cookies, missing, are not ones removed.
   */
  Rpc.make("cookies.read", {
    success: Schema.Struct({ cookies: Schema.Array(BrowserCookie), scope: BrowserLinkScope }),
    error: BrowserHostError,
  }),
  /** Sets and removes cookies of the sites it covers; it reports none of it back. */
  Rpc.make("cookies.write", {
    payload: { changes: BrowserCookieChanges },
    error: BrowserHostError,
  }),
  /**
   * The browser's bookmarks, as they change, until the connection ends: only
   * on a link whose hello names it (`link`).
   */
  Rpc.make("bookmarks.events", {
    success: LinkedBookmarksEvent,
    error: BrowserHostError,
    stream: true,
  }),
  /**
   * Changes the browser's bookmarks, in order, and answers what it made and
   * its bookmarks after: only on a link whose hello names it. The browser
   * tells none of it back on `bookmarks.events` but in what follows it.
   */
  Rpc.make("bookmarks.write", {
    payload: { changes: Schema.Array(LinkedBookmarkChange) },
    success: LinkedBookmarksWritten,
    error: BrowserHostError,
  }),
);
