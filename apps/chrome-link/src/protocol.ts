// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  BrowserCookie,
  BrowserCookieChanges,
  type BrowserCookieKey,
  BrowserLinkScope,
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

/** Bumped when a change would break an extension and an app built a version apart. */
export const LINK_PROTOCOL_VERSION = 1;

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

/** The browsers that run the extension, as it tells them apart. */
export const LinkedBrowser = Schema.Literals(["chrome", "edge", "brave", "chromium"]);
export type LinkedBrowser = typeof LinkedBrowser.Type;

/** An id the extension mints: its link, its store, a run of its browser. */
export const LinkToken = Schema.String.check(Schema.isMinLength(16), Schema.isMaxLength(200));
export type LinkToken = typeof LinkToken.Type;

/** A call the app makes, by a number it gives, which the answer names. */
export const CallId = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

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
  /** The app forgot the link, as asked (`unlinked`, `unheard`), or revoked it. */
  Schema.TaggedStruct("unlink", {}),
]);
export type AppMessage = typeof AppMessage.Type;

export const decodeExtensionMessage = Schema.decodeUnknownOption(ExtensionMessage);
export const decodeAppMessage = Schema.decodeUnknownOption(AppMessage);
