// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Schema from "effect/Schema";

// What the popup asks of the extension's service worker, which keeps the
// link: each request is answered with the view after it (`LinkView`).

export const PopupRequest = Schema.Union([
  Schema.TaggedStruct("view", {}),
  Schema.TaggedStruct("unshare", { site: Schema.String }),
  Schema.TaggedStruct("unlink", {}),
  Schema.TaggedStruct("relink", {}),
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

/** What the popup shows: where the link stands, and the sites shared. */
export const LinkView = Schema.Struct({
  state: LinkState,
  sites: Schema.Array(Schema.String),
});
export type LinkView = typeof LinkView.Type;

export const decodeLinkView = Schema.decodeUnknownOption(LinkView);
