// SPDX-License-Identifier: AGPL-3.0-or-later
import { BrowserLinkScope } from "@j3-bots/contracts";
import * as Schema from "effect/Schema";

// J3 Link for Chrome on this computer (decision 0141), as Settings → Browser
// shows it: whether the person set it up, the browsers they linked through
// it, the sites each shares and whether it keeps its bookmarks and history
// in step (decision 0171), and the browsers unlinked whose sites they have
// not said whether to keep. The main process holds it; the page asks.

const Version = Schema.String.check(Schema.isMaxLength(32));

/** The browsers J3 Link runs in, as it names them (`apps/chrome-link/src/protocol.ts`). */
export const ChromeLinkKind = Schema.Literals(["chrome", "edge", "brave", "chromium"]);
export type ChromeLinkKind = typeof ChromeLinkKind.Type;

/** A link, by the id J3 Link minted for it. */
export const ChromeLinkId = Schema.String.check(Schema.isMinLength(16), Schema.isMaxLength(200));
export type ChromeLinkId = typeof ChromeLinkId.Type;

/** A browser linked through J3 Link. */
export const ChromeLinkBrowser = Schema.Struct({
  /** The link, as the extension names it: another after each Unlink. */
  id: ChromeLinkId,
  browser: ChromeLinkKind,
  /** The name the person gave the browser's profile in the extension, as "Work"; empty for none. */
  name: Schema.String.check(Schema.isMaxLength(40)),
  sites: BrowserLinkScope,
  /** Whether the browser is running with the extension, connected to the app now. */
  connected: Schema.Boolean,
  /** The extension's version as it last said, or `null` before it said one in this run. */
  extension: Schema.NullOr(Version),
  /** Whether that version is older than the one the app carries. */
  outdated: Schema.Boolean,
  /** Whether the extension connected now keeps bookmarks and history in step: an older one cannot. */
  syncable: Schema.Boolean,
  /** Whether its bookmarks are kept in step with J3 Bots'. */
  bookmarks: Schema.Boolean,
  /** Whether its history is brought to this computer's. */
  history: Schema.Boolean,
});
export type ChromeLinkBrowser = typeof ChromeLinkBrowser.Type;

/** A browser unlinked, from it or from J3 Bots, with the sites it shared, until the person chooses. */
export const ChromeLinkUnlinked = Schema.Struct({
  id: ChromeLinkId,
  browser: ChromeLinkKind,
  sites: BrowserLinkScope,
});
export type ChromeLinkUnlinked = typeof ChromeLinkUnlinked.Type;

export const ChromeLinkState = Schema.Struct({
  /** Whether the person set J3 Link up here: the browsers can start its host. */
  setUp: Schema.Boolean,
  /** The extension's version this app carries, or `null` when its build carries none. */
  bundled: Schema.NullOr(Version),
  browsers: Schema.Array(ChromeLinkBrowser),
  unlinked: Schema.Array(ChromeLinkUnlinked),
});
export type ChromeLinkState = typeof ChromeLinkState.Type;

/**
 * What the page asks of J3 Link, each answered with the state after it:
 *
 * - `state`: nothing; the state now.
 * - `setUp`: sets the host up for the browsers on this computer, puts the
 *   extension the app carries in its folder, and opens that folder. Again,
 *   it puts the app's newer extension there.
 * - `revoke`: forgets a linked browser; the extension unlinks itself as it
 *   next connects, and its sites wait for the person's choice.
 * - `settled`: the person chose about an unlinked browser's sites.
 * - `setSync`: turns a connected linked browser's bookmarks or history on
 *   or off; what is given changes.
 */
export const ChromeLinkRequest = Schema.Union([
  Schema.TaggedStruct("state", {}),
  Schema.TaggedStruct("setUp", {}),
  Schema.TaggedStruct("revoke", { id: ChromeLinkId }),
  Schema.TaggedStruct("settled", { id: ChromeLinkId }),
  Schema.TaggedStruct("setSync", {
    id: ChromeLinkId,
    bookmarks: Schema.optionalKey(Schema.Boolean),
    history: Schema.optionalKey(Schema.Boolean),
  }),
]);
export type ChromeLinkRequest = typeof ChromeLinkRequest.Type;
