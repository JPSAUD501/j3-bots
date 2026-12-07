// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  BookmarkId,
  BrowserCookie,
  BrowserCookieChanges,
  type BrowserCookieKey,
  BrowserLinkScope,
  LinkedBookmarkChange,
  LinkedBookmarkId,
  LinkedBookmarks,
} from "@j3-bots/contracts";
import * as Schema from "effect/Schema";

// What J3 Link for Chrome and the J3 Bots desktop app say to each other over
// native messaging (decision 0141): one JSON message a frame, each way. The
// browser starts the desktop app's host for the extension, and the host
// hands each frame to the app as it came; the app relays the server's calls
// on the sign-ins to the extension, and the extension's changes to the
// server. Nothing here leaves the computer but through the app.

/** The native messaging host's name, as the browsers find its manifest. */
export const NATIVE_HOST_NAME = "dev.j3bots.chrome_link";

/**
 * The extension's id, which the `key` in its manifest fixes: the only origin
 * the host's manifest lets start it.
 */
export const EXTENSION_ID = "cjkjkplnplnjoepdpjmnbebpedbidimm";

/**
 * Bumped when a change would break an extension and an app built a version
 * apart. 2 adds bookmarks, history and the profile's name (decision 0159);
 * the app still links an extension of 1, for its sites alone.
 */
export const LINK_PROTOCOL_VERSION = 2;

/** The oldest protocol the app still links. */
export const OLDEST_LINK_PROTOCOL = 1;

/** The most bytes of one message to the extension: Chrome takes 1 MiB at most. */
export const MAX_MESSAGE_TO_EXTENSION = 1024 * 1024;

/**
 * The most bytes of one message the app takes from the extension, well
 * under the 64 MiB Chrome allows: the extension sends cookies in parts
 * (`PART_BUDGET`), so only a message that is not the extension's comes
 * near it.
 */
export const MAX_MESSAGE_TO_APP = 16 * 1024 * 1024;

/**
 * The most bytes of cookies either side puts in one message, as JSON, under
 * the smaller of the two limits with room for the message's own words.
 */
export const PART_BUDGET = MAX_MESSAGE_TO_EXTENSION - 16 * 1024;

const bytesOf = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;

/**
 * `changes` in parts each under `budget` bytes as JSON, removals first, in
 * their order. One cookie never needs a part to itself: a cookie is a few
 * kilobytes at most, as browsers keep them.
 */
export const partsOf = (
  changes: BrowserCookieChanges,
  budget: number = PART_BUDGET,
): ReadonlyArray<BrowserCookieChanges> => {
  interface Part {
    readonly set: Array<BrowserCookie>;
    readonly removed: Array<BrowserCookieKey>;
  }
  const empty = (): Part => ({ set: [], removed: [] });
  const parts: Array<Part> = [];
  let part = empty();
  let size = bytesOf(part);
  const add = (cost: number, put: (into: Part) => void) => {
    if (size + cost > budget && (part.set.length > 0 || part.removed.length > 0)) {
      parts.push(part);
      part = empty();
      size = bytesOf(part);
    }
    put(part);
    size += cost;
  };
  for (const key of changes.removed) add(bytesOf(key) + 1, (into) => into.removed.push(key));
  for (const cookie of changes.set) add(bytesOf(cookie) + 1, (into) => into.set.push(cookie));
  if (part.set.length > 0 || part.removed.length > 0 || parts.length === 0) parts.push(part);
  return parts;
};

/** `items` in parts each under `budget` bytes as JSON, in their order: a bookmark write's changes. */
export const listParts = <A>(
  items: ReadonlyArray<A>,
  budget: number = PART_BUDGET,
): ReadonlyArray<ReadonlyArray<A>> => {
  const parts: Array<Array<A>> = [];
  let part: Array<A> = [];
  let size = 2;
  for (const item of items) {
    const cost = bytesOf(item) + 1;
    if (size + cost > budget && part.length > 0) {
      parts.push(part);
      part = [];
      size = 2;
    }
    part.push(item);
    size += cost;
  }
  if (part.length > 0 || parts.length === 0) parts.push(part);
  return parts;
};

/** The browsers that run the extension, as it tells them apart. */
export const LinkedBrowser = Schema.Literals(["chrome", "edge", "brave", "chromium"]);
export type LinkedBrowser = typeof LinkedBrowser.Type;

/** An id the extension mints: its link, its store, a run of its browser. */
export const LinkToken = Schema.String.check(Schema.isMinLength(16), Schema.isMaxLength(200));
export type LinkToken = typeof LinkToken.Type;

/** A call the app makes, by a number it gives, which the answer names. */
export const CallId = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

/** The most characters of the name the person gives a profile. */
export const MAX_PROFILE_NAME = 40;

/** The name the person gave the browser's profile in the popup, as "Work"; empty for none. */
export const ProfileName = Schema.String.check(Schema.isMaxLength(MAX_PROFILE_NAME));

/**
 * What the person keeps in step with J3 Bots besides the sites they share:
 * the bookmarks, since when (in milliseconds since the epoch; a later one
 * wins on a computer, decision 0159), and the history.
 */
export const LinkSync = Schema.Struct({
  bookmarks: Schema.NullOr(Schema.Number),
  history: Schema.Boolean,
});
export type LinkSync = typeof LinkSync.Type;

export const NO_SYNC: LinkSync = { bookmarks: null, history: false };

/** How far back the history is read: 90 days. */
export const HISTORY_DAYS = 90;
/** The most pages of the history one message carries: as many as J3 Bots' history keeps. */
export const MAX_HISTORY_PAGES = 2_000;
/** The most visits it carries, all its pages together. */
export const MAX_HISTORY_VISITS = 10_000;

/** A page of the browser's history, with its visits there in the last `HISTORY_DAYS`, the latest first. */
export const HistoryPage = Schema.Struct({
  url: Schema.String.check(Schema.isMaxLength(8192)),
  title: Schema.String.check(Schema.isMaxLength(1024)),
  visits: Schema.Array(
    Schema.Struct({
      /** In milliseconds since the epoch. */
      at: Schema.Int,
      /** The page loaded again: it counts for no visit. */
      reload: Schema.optionalKey(Schema.Literal(true)),
    }),
  ).check(Schema.isMaxLength(MAX_HISTORY_VISITS)),
});
export type HistoryPage = typeof HistoryPage.Type;

/** What the extension says to the app. */
export const ExtensionMessage = Schema.Union([
  /**
   * Who it is, first on every connection: its link (a new one after each
   * Unlink), the browser it runs in, its own version, its store and run as
   * the sign-ins name them, and the sites it shares.
   */
  Schema.TaggedStruct("hello", {
    protocol: Schema.Int,
    link: LinkToken,
    browser: Schema.Struct({
      kind: LinkedBrowser,
      version: Schema.String.check(Schema.isMaxLength(64)),
    }),
    extension: Schema.String.check(Schema.isMaxLength(32)),
    cookieStore: LinkToken,
    browserRun: LinkToken,
    scope: BrowserLinkScope,
    /** What it keeps in step besides; an extension of protocol 1 keeps nothing more. */
    sync: Schema.optionalKey(LinkSync),
    /** The profile's name, from protocol 2. */
    name: Schema.optionalKey(ProfileName),
  }),
  /**
   * The cookies of the sites it shares, for `readCookies`, in parts under
   * `PART_BUDGET`: each with the sites it read them under, the last one
   * marked.
   */
  Schema.TaggedStruct("cookies", {
    call: CallId,
    cookies: Schema.Array(BrowserCookie),
    scope: BrowserLinkScope,
    last: Schema.Boolean,
  }),
  /** `writeCookies` is done. */
  Schema.TaggedStruct("written", { call: CallId }),
  /** The browser failed `readCookies` or `writeCookies`. */
  Schema.TaggedStruct("failed", { call: CallId }),
  /** Its sites changed these cookies: in parts under `PART_BUDGET`, as they are many. */
  Schema.TaggedStruct("cookiesChanged", { changes: BrowserCookieChanges }),
  /** The person shared a site more, or one less. */
  Schema.TaggedStruct("scopeChanged", { scope: BrowserLinkScope }),
  /** The person pressed Unlink: these were the sites it shared. */
  Schema.TaggedStruct("unlinked", { scope: BrowserLinkScope }),
  /** The person, or the app's `setSync`, changed what it keeps in step. */
  Schema.TaggedStruct("syncChanged", { sync: LinkSync }),
  /** The person named the profile. */
  Schema.TaggedStruct("named", { name: ProfileName }),
  /**
   * Its bookmarks, as it keeps them in step: once it keeps them, and after
   * each change, gathered, unless they are the same as it last told.
   */
  Schema.TaggedStruct("bookmarks", { bookmarks: LinkedBookmarks }),
  /** `writeBookmarks` is done: what it made, and its bookmarks after. */
  Schema.TaggedStruct("bookmarksWritten", {
    call: CallId,
    made: Schema.Array(Schema.Struct({ ref: BookmarkId, id: LinkedBookmarkId })),
    bookmarks: LinkedBookmarks,
  }),
  /**
   * These pages of its history, each with every visit it holds there now;
   * `whole` when they are all it holds, as after a read of the whole.
   */
  Schema.TaggedStruct("history", {
    pages: Schema.Array(HistoryPage).check(Schema.isMaxLength(MAX_HISTORY_PAGES)),
    whole: Schema.Boolean,
  }),
  /** The browser removed these pages from its history, with every visit to them. */
  Schema.TaggedStruct("historyForgotten", {
    urls: Schema.Array(Schema.String.check(Schema.isMaxLength(8192))).check(
      Schema.isMaxLength(MAX_HISTORY_PAGES),
    ),
  }),
  /**
   * In place of a hello, first on a connection: the person pressed Unlink on
   * `link` while the app did not hear it, closed or not answering. The app
   * forgets the link as it does for `unlinked`, and answers `unlink`.
   */
  Schema.TaggedStruct("unheard", {
    protocol: Schema.Int,
    link: LinkToken,
    scope: BrowserLinkScope,
  }),
]);
export type ExtensionMessage = typeof ExtensionMessage.Type;

/**
 * Where the link stands, as the app tells the extension:
 *
 * - `asking`: the app is asking the person whether to link this browser.
 * - `linked`: it is linked, and its sites sync with J3 Bots.
 * - `waiting`: it is linked, but the app is not connected to its server now.
 * - `declined`: the person said no; the extension waits for them to ask again.
 * - `appClosed`: the host found no app running.
 * - `otherProtocol`: the app speaks another version of this protocol.
 */
export const LinkStatus = Schema.Literals([
  "asking",
  "linked",
  "waiting",
  "declined",
  "appClosed",
  "otherProtocol",
]);
export type LinkStatus = typeof LinkStatus.Type;

/** What the app says to the extension. */
export const AppMessage = Schema.Union([
  Schema.TaggedStruct("status", { status: LinkStatus }),
  Schema.TaggedStruct("readCookies", { call: CallId }),
  Schema.TaggedStruct("writeCookies", { call: CallId, changes: BrowserCookieChanges }),
  /** Changes its bookmarks, in order: a part of the server's write, under `PART_BUDGET`. */
  Schema.TaggedStruct("writeBookmarks", {
    call: CallId,
    changes: Schema.Array(LinkedBookmarkChange),
  }),
  /** The person changed in J3 Bots what it keeps in step: what is given changes. */
  Schema.TaggedStruct("setSync", {
    bookmarks: Schema.optionalKey(Schema.Boolean),
    history: Schema.optionalKey(Schema.Boolean),
  }),
  /** The app forgot the link, as asked (`unlinked`, `unheard`), or revoked it. */
  Schema.TaggedStruct("unlink", {}),
]);
export type AppMessage = typeof AppMessage.Type;

export const decodeExtensionMessage = Schema.decodeUnknownOption(ExtensionMessage);
export const decodeAppMessage = Schema.decodeUnknownOption(AppMessage);
