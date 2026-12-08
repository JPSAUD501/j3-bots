// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Schema from "effect/Schema";

// What the popup asks of the extension's service worker, which keeps the
// link: each request is answered with the view after it (`LinkView`).

export const PopupRequest = Schema.Union([
  Schema.TaggedStruct("view", {}),
  Schema.TaggedStruct("unshare", { site: Schema.String }),
  Schema.TaggedStruct("unlink", {}),
  Schema.TaggedStruct("relink", {}),
  Schema.TaggedStruct("setSync", {
    bookmarks: Schema.optionalKey(Schema.Boolean),
    history: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.TaggedStruct("rename", { name: Schema.String.check(Schema.isMaxLength(200)) }),
]);
export type PopupRequest = typeof PopupRequest.Type;

export const decodePopupRequest = Schema.decodeUnknownOption(PopupRequest);

/**
 * Where the link stands, as the popup shows it: the app's status
 * (`LinkStatus`), or before it, `connecting` and `noHost` (the app has not
 * set this browser up), or why the extension stopped reaching the app.
 */
export const LinkState = Schema.Literals([
  "asking",
  "linked",
  "waiting",
  "declined",
  "appClosed",
  "otherProtocol",
  "connecting",
  "noHost",
  "unlinked",
]);

export type LinkState = typeof LinkState.Type;

/**
 * What the popup shows: where the link stands, the sites shared, whether
 * the bookmarks are kept in step (`tooMany`: on, but the browser keeps more
 * than the link does) and the history, and the profile's name.
 */
export const LinkView = Schema.Struct({
  state: LinkState,
  sites: Schema.Array(Schema.String),
  bookmarks: Schema.Literals(["off", "on", "tooMany"]),
  history: Schema.Boolean,
  name: Schema.String,
});
export type LinkView = typeof LinkView.Type;

export const decodeLinkView = Schema.decodeUnknownOption(LinkView);
