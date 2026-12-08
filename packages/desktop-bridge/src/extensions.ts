// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  BrowserExtensionIcon,
  BrowserExtensionId,
  BrowserExtensionReach,
  BrowserExtensionReview,
} from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

// The extensions of the desktop app's shared tabs (decision 0129), as the
// main process tells the pages that show them: the extensions page, the
// toolbar's buttons and Settings → Browser. Apart from the browser's own
// state, on a channel of their own (`browserExtensions`), so a window that
// shows no extension, such as quick access, neither loads these schemas nor
// receives the extensions' icons each time a tab changes.

const Text = (max: number) => Schema.String.check(Schema.isMaxLength(max));

/**
 * Why Google withdrew an extension from the Chrome Web Store, as its update
 * service says: as malware, for breaking the store's policy, or as unwanted
 * software. One withdrawn is turned off and stays off.
 */
export const ExtensionWithdrawal = Schema.Literals(["malware", "policy", "unwanted"]);
export type ExtensionWithdrawal = typeof ExtensionWithdrawal.Type;

/**
 * An extension of the shared tabs (decision 0129), as the extensions page,
 * the toolbar and Settings show it.
 *
 * - `source`: it came with the app; the person added it from the Chrome Web
 *   Store, where `withdrawn` says Google took it down, and `update` names a
 *   newer version that asks for more than this one, which waits for the
 *   person's yes (one that asks for no more installs by itself); or the
 *   person loaded it from a folder on this computer, which it is read from
 *   again as it starts.
 * - `on`: the person's choice. `running`: it is loaded now; an extension
 *   on that is not running failed to load, as `failed` says.
 * - `permissions`: the APIs it asks for, by their manifest names;
 *   `hosts`: the sites it can read and change, as match patterns.
 * - `missing`: the APIs it asks for that this browser does not have, which
 *   it finds undefined; `onServer`: those of them it has in the bots'
 *   browser on the server, which runs an extension from the store too.
 * - `buttonIcon`: where its toolbar button's icon is drawn from, while it
 *   runs and has a button: a `crx:` address the app answers, to which the
 *   page adds the tab's `extensionTab` as `tabId`, for the icon it set there.
 */
export const DesktopExtension = Schema.Struct({
  id: BrowserExtensionId,
  name: Text(256),
  version: Text(64),
  description: Text(1024),
  source: Schema.Union([
    Schema.TaggedStruct("bundled", {}),
    Schema.TaggedStruct("store", {
      withdrawn: Schema.NullOr(ExtensionWithdrawal),
      update: Schema.NullOr(Schema.Struct({ version: Text(64), ...BrowserExtensionReach })),
    }),
    Schema.TaggedStruct("unpacked", { path: Text(4096) }),
  ]),
  on: Schema.Boolean,
  running: Schema.Boolean,
  failed: Schema.NullOr(Text(1024)),
  pinned: Schema.Boolean,
  icon: Schema.NullOr(BrowserExtensionIcon),
  options: Schema.Boolean,
  ...BrowserExtensionReach,
  buttonIcon: Schema.NullOr(Text(512)),
  /**
   * How many errors it has reported since the app started, or since the
   * person cleared them (`ExtensionError`); the list is read apart, on the
   * page that shows it. An app before them sends none.
   */
  errors: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(0)),
  ),
});
export type DesktopExtension = typeof DesktopExtension.Type;

/**
 * An extension from the Chrome Web Store, downloaded and verified, that
 * waits for the person's yes before it is added, as a bot's card asks too
 * (`BrowserExtensionReview`).
 */
export const ExtensionReview = BrowserExtensionReview;
export type ExtensionReview = BrowserExtensionReview;

/**
 * Why an extension could not be added from the Chrome Web Store:
 * - `notStore`: what was given is not a store link or an extension's id;
 * - `unknown`: the store has no such extension for this browser;
 * - `withdrawn`: Google withdrew it;
 * - `unreachable`: the store did not answer;
 * - `package`: its package was not the store's, or not one this browser runs
 *   (Manifest V3 only);
 * - `installed`: it is here already.
 */
export const ExtensionAddFailure = Schema.Literals([
  "notStore",
  "unknown",
  "withdrawn",
  "unreachable",
  "package",
  "installed",
]);
export type ExtensionAddFailure = typeof ExtensionAddFailure.Type;

/**
 * The browser's extensions. `unavailable` says why none runs in this copy
 * of the app: `no-sandbox`, Chromium's sandbox is off, which the extensions'
 * workers need. `null` while they run. `review`: the extension waiting for
 * the person's yes, over the browser's window. `adding`: one being fetched
 * from the store, or why the last one could not be.
 */
export const DesktopExtensions = Schema.Struct({
  unavailable: Schema.NullOr(Schema.Literal("no-sandbox")),
  extensions: Schema.Array(DesktopExtension).check(Schema.isMaxLength(200)),
  review: Schema.NullOr(ExtensionReview),
  adding: Schema.NullOr(
    Schema.Union([
      Schema.TaggedStruct("fetching", {}),
      Schema.TaggedStruct("failed", { reason: ExtensionAddFailure }),
    ]),
  ),
});
export type DesktopExtensions = typeof DesktopExtensions.Type;

/** What a toolbar button of an extension shows, for every tab or for one. */
const ExtensionActionDetails = {
  title: Schema.optional(Schema.String),
  text: Schema.optional(Schema.String),
  color: Schema.optional(Schema.Union([Schema.String, Schema.Array(Schema.Finite)])),
  popup: Schema.optional(Schema.String),
  iconModified: Schema.optional(Schema.Finite),
};

/**
 * The extensions' toolbar buttons, as electron-chrome-extensions 4.10.0
 * answers `browserAction.getState` (`src/browser/api/browser-action.ts`):
 * each extension's defaults, and what it set for a tab by the tab's
 * `extensionTab`. The window's preload asks the library for it, as the
 * library's own toolbar element does.
 */
export const ExtensionActions = Schema.Struct({
  activeTabId: Schema.optional(Schema.Int),
  actions: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      tabs: Schema.Record(Schema.String, Schema.Struct(ExtensionActionDetails)),
      ...ExtensionActionDetails,
    }),
  ),
});
export type ExtensionActions = typeof ExtensionActions.Type;

/**
 * A press on the button of `extensionId`, which shows no popup, for the tab
 * `tabId` (`extensionTab`), as electron-chrome-extensions 4.10.0 takes it
 * (`browserAction.activate`).
 */
export const ExtensionPress = Schema.Struct({
  eventType: Schema.Literal("click"),
  extensionId: BrowserExtensionId,
  tabId: Schema.Int,
});
export type ExtensionPress = typeof ExtensionPress.Type;

/**
 * A press on an extension's button that the main process asks the browser's
 * window for, on its tab in front: by the extension itself
 * (`chrome.action.openPopup`), which opens its popup and is nothing where it
 * has none, or by the person, from a row of the page's menu, which does what
 * their press of the button does, the popup or the extension's click.
 */
export const ExtensionPressAsked = Schema.Struct({
  extension: BrowserExtensionId,
  by: Schema.Literals(["extension", "person"]),
});
export type ExtensionPressAsked = typeof ExtensionPressAsked.Type;

/**
 * An error an extension reported, as its Errors list shows it, like
 * Chrome's: where it came from (its service worker; one of its pages, a
 * popup, its options or a script it put in a site's page; or its loading),
 * what it said, the file and line it names, and the page it was in. The same
 * error again is counted on its first, which moves to the top.
 */
export const ExtensionError = Schema.Struct({
  id: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  from: Schema.Literals(["worker", "page", "load"]),
  message: Text(2_000),
  source: Schema.NullOr(
    Schema.Struct({ url: Text(2_048), line: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)) }),
  ),
  /** The page it happened in, for one from a page. */
  page: Schema.NullOr(Text(2_048)),
  count: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
});
export type ExtensionError = typeof ExtensionError.Type;

/** An extension's errors, the latest first (`browserExtensionErrors`). */
export const ExtensionErrors = Schema.Array(ExtensionError).check(Schema.isMaxLength(100));
export type ExtensionErrors = typeof ExtensionErrors.Type;
