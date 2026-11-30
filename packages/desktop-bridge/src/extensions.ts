// SPDX-License-Identifier: AGPL-3.0-or-later
import { BrowserExtensionId } from "@j3-bots/contracts";
import * as Schema from "effect/Schema";

// The extensions of the desktop app's shared tabs (decision 0129), as the
// main process tells the pages that show them: the extensions page, the
// toolbar's buttons and Settings → Browser. Apart from the browser's own
// state, on a channel of their own (`browserExtensions`), so a window that
// shows no extension, such as quick access, neither loads these schemas nor
// receives the extensions' icons each time a tab changes.

const Text = (max: number) => Schema.String.check(Schema.isMaxLength(max));

/** The longest icon an extension's row carries: a 32-pixel PNG, as a data URL. */
const ExtensionIcon = Schema.String.check(
  Schema.isStartingWith("data:image/png;base64,"),
  Schema.isMaxLength(200_000),
);

/**
 * An extension of the shared tabs (decision 0129), as the extensions page,
 * the toolbar and Settings show it.
 *
 * - `source`: it came with the app, or the person loaded it from a folder
 *   on this computer, which it is read from again as it starts.
 * - `on`: the person's choice. `running`: it is loaded now; an extension
 *   on that is not running failed to load, as `failed` says.
 * - `permissions`: the APIs it asks for, by their manifest names;
 *   `hosts`: the sites it can read and change, as match patterns.
 * - `missing`: the APIs it asks for that this browser does not have, which
 *   it finds undefined.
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
    Schema.TaggedStruct("unpacked", { path: Text(4096) }),
  ]),
  on: Schema.Boolean,
  running: Schema.Boolean,
  failed: Schema.NullOr(Text(1024)),
  pinned: Schema.Boolean,
  icon: Schema.NullOr(ExtensionIcon),
  options: Schema.Boolean,
  permissions: Schema.Array(Text(128)).check(Schema.isMaxLength(200)),
  hosts: Schema.Array(Text(1024)).check(Schema.isMaxLength(200)),
  missing: Schema.Array(Text(128)).check(Schema.isMaxLength(200)),
  buttonIcon: Schema.NullOr(Text(512)),
});
export type DesktopExtension = typeof DesktopExtension.Type;

/**
 * The browser's extensions. `unavailable` says why none runs in this copy
 * of the app: `no-sandbox`, Chromium's sandbox is off, which the extensions'
 * workers need. `null` while they run.
 */
export const DesktopExtensions = Schema.Struct({
  unavailable: Schema.NullOr(Schema.Literal("no-sandbox")),
  extensions: Schema.Array(DesktopExtension).check(Schema.isMaxLength(200)),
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
