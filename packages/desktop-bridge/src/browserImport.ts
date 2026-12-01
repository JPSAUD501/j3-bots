// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  AddressFields,
  CardFields,
  MAX_IMPORTED_ADDRESSES,
  MAX_IMPORTED_CARDS,
} from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

// Bringing another browser's data into J3 Bots' browser, from the browsers on
// this computer, and making the app the system's web browser. The main
// process finds and reads the other browsers' profiles, and only when the
// person asks in Settings → Browser; the page shows what was found, and
// writes the bookmarks, the addresses and the cards to the server. Sign-ins never reach
// the page: the main process writes them into the shared sign-ins itself.
//
// The page may come from a server of another version than the app's: what a
// version added is left out by one before it, and read as nothing.

const Text = (max: number) => Schema.String.check(Schema.isMaxLength(max));
const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
/** A count a version before it leaves out: none. */
const AddedCount = Count.pipe(Schema.withDecodingDefaultKey(Effect.succeed(0)));

/** The browsers whose profiles the app reads. */
export const ImportBrowser = Schema.Literals(["chrome", "chromium", "edge", "brave", "firefox"]);
export type ImportBrowser = typeof ImportBrowser.Type;

/** A profile the app found, by an id it minted for this launch. */
export const ImportSourceId = Text(64)
  .check(Schema.isMinLength(1))
  .pipe(Schema.brand("ImportSourceId"));
export type ImportSourceId = typeof ImportSourceId.Type;

/** A profile of another browser on this computer, by the name that browser gives it. */
export const ImportSource = Schema.Struct({
  id: ImportSourceId,
  browser: ImportBrowser,
  /** Empty when the browser names its only profile nothing. */
  profile: Text(200),
});
export type ImportSource = typeof ImportSource.Type;

/**
 * Whether a profile's sign-ins (its cookies) can be brought in, and how:
 *
 * - `open`: they are not encrypted (Firefox), or only with Chromium's
 *   fixed fallback key, used where no key store was there.
 * - `ask`: they are encrypted under a key the system keeps for that browser,
 *   in the macOS keychain or a Linux secret service, and the system decides
 *   whether the app may read it. macOS always asks the person; a Linux
 *   secret service asks for its password while it is locked.
 * - `protected`: the browser keeps them where only it can read them (Chrome,
 *   Edge and Brave on Windows), and they cannot be brought in.
 * - `no-tool`: Linux, where the system's tool that reads its secret service
 *   (`secret-tool`) is not installed.
 * - `none`: the profile keeps no cookies.
 */
export const ImportSignInsReach = Schema.Literals(["open", "ask", "protected", "no-tool", "none"]);
export type ImportSignInsReach = typeof ImportSignInsReach.Type;

/** What a profile holds that the app can bring in, read without its sign-ins' key. */
export const ImportPreview = Schema.Union([
  Schema.TaggedStruct("read", {
    bookmarks: Count,
    /** The pages it visited, at most as many as J3 Bots' history keeps. */
    history: Count,
    signIns: ImportSignInsReach,
    /** The addresses it fills forms with, as the person saved them there (decision 0144). */
    addresses: AddedCount,
    /** The payment cards it fills forms with, counted without opening them (decision 0146). */
    cards: AddedCount,
    /** Whether its cards can be read, and how: under the same key as its sign-ins. */
    cardsReach: ImportSignInsReach.pipe(Schema.withDecodingDefaultKey(Effect.succeed("none"))),
  }),
  /** The profile's files could not be read: the browser removed them, or they are damaged. */
  Schema.TaggedStruct("unreadable", {}),
]);
export type ImportPreview = typeof ImportPreview.Type;

/** A site a profile keeps cookies for: its registrable domain, as Settings lists sites. */
export const ImportSite = Schema.Struct({ site: Text(253), cookies: Count });
export type ImportSite = typeof ImportSite.Type;

/**
 * A profile's sign-ins, read once the person asked:
 *
 * - `sites`: each site its cookies are for, the most cookies first. The
 *   cookies stay in the main process until the person chooses.
 * - `refused`: the system kept the browser's key (the person said no, or it
 *   was not there), so nothing was read.
 * - and `protected`, `no-tool`, `none` and `unreadable` as in the preview.
 */
export const ImportSignIns = Schema.Union([
  Schema.TaggedStruct("sites", { sites: Schema.Array(ImportSite) }),
  Schema.TaggedStruct("refused", {}),
  Schema.TaggedStruct("protected", {}),
  Schema.TaggedStruct("no-tool", {}),
  Schema.TaggedStruct("none", {}),
  Schema.TaggedStruct("unreadable", {}),
]);
export type ImportSignIns = typeof ImportSignIns.Type;

/** The folders another browser always has, which its bookmarks are in. */
export const ImportBookmarkRoot = Schema.Literals(["bar", "other", "mobile", "menu"]);
export type ImportBookmarkRoot = typeof ImportBookmarkRoot.Type;

/** The most bookmarks and folders one import carries: what the server keeps at most. */
export const MAX_IMPORTED_BOOKMARKS = 5000;

/** The most sites one import brings the sign-ins of. */
export const MAX_IMPORTED_SITES = 5000;

/**
 * A bookmark or a folder, in the order the other browser keeps them: in its
 * folder (`parent`), a root or a folder earlier in the same list, after the
 * ones before it there.
 */
export const ImportedBookmark = Schema.Union([
  Schema.TaggedStruct("link", {
    title: Text(300),
    /** An `http:` or `https:` address: no other bookmark is brought in. */
    url: Text(4096),
    parent: Schema.Union([ImportBookmarkRoot, Count]),
  }),
  Schema.TaggedStruct("folder", {
    title: Text(300),
    parent: Schema.Union([ImportBookmarkRoot, Count]),
  }),
]);
export type ImportedBookmark = typeof ImportedBookmark.Type;

/**
 * What to bring in from a profile. `sites` are sites its sign-ins listed
 * (`ImportSignIns`), whose cookies join the shared sign-ins.
 */
export const ImportRequest = Schema.Struct({
  source: ImportSourceId,
  bookmarks: Schema.Boolean,
  history: Schema.Boolean,
  sites: Schema.Array(Text(253)).check(Schema.isMaxLength(MAX_IMPORTED_SITES)),
  /** Its addresses, which come back to the page for the server to save. */
  addresses: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
  /** Its cards, which come back to the page for the server to save. */
  cards: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
});
export type ImportRequest = typeof ImportRequest.Type;

/**
 * A profile's cards, read once the person asked to bring them in: `read`,
 * each one without its security code, which is never read; `kept`, the
 * system kept the browser's key (the person said no, or it was not there,
 * or the app has no way to ask), so none was read.
 */
export const ImportedCards = Schema.Union([
  Schema.TaggedStruct("read", {
    cards: Schema.Array(CardFields).check(Schema.isMaxLength(MAX_IMPORTED_CARDS)),
  }),
  Schema.TaggedStruct("kept", {}),
]);
export type ImportedCards = typeof ImportedCards.Type;

/**
 * What was brought in: the visits added to the history, the sites whose
 * cookies were added to the shared sign-ins, and the bookmarks, the
 * addresses and the cards, for the page to write to the server (`null` when
 * they were not asked for). `unreadable`: the profile could not be read, and nothing was
 * brought in.
 */
export const ImportResult = Schema.Union([
  Schema.TaggedStruct("imported", {
    history: Count,
    sites: Count,
    bookmarks: Schema.NullOr(
      Schema.Array(ImportedBookmark).check(Schema.isMaxLength(MAX_IMPORTED_BOOKMARKS)),
    ),
    addresses: Schema.NullOr(
      Schema.Array(AddressFields).check(Schema.isMaxLength(MAX_IMPORTED_ADDRESSES)),
    ).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
    cards: Schema.NullOr(ImportedCards).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
  }),
  Schema.TaggedStruct("unreadable", {}),
]);
export type ImportResult = typeof ImportResult.Type;

/**
 * The app as the system's web browser:
 *
 * - `isDefault`: whether the system opens web links in it (`unknown` where
 *   the app cannot ask);
 * - `how` it becomes the default: `here`, the app asks the system, which may
 *   confirm with the person (macOS); `system-settings`, the person picks it
 *   in the system's own settings, which the app opens (Windows);
 * - `openLinks`: whether links in conversations open in its browser, beside
 *   the conversation, rather than in the system's browser.
 */
export const DefaultBrowserState = Schema.Struct({
  isDefault: Schema.Literals(["yes", "no", "unknown"]),
  how: Schema.Literals(["here", "system-settings"]),
  openLinks: Schema.Boolean,
});
export type DefaultBrowserState = typeof DefaultBrowserState.Type;

export const OpenLinksRequest = Schema.Struct({ on: Schema.Boolean });
export type OpenLinksRequest = typeof OpenLinksRequest.Type;
