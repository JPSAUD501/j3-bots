// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  BrowserExtensionIcon,
  BrowserExtensionId,
  BrowserExtensionReach,
  BrowserExtensionReview,
  BrowserExtensionSite,
  BrowserExtensionSiteAccess,
  MAX_BROWSER_EXTENSION_SITES,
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

/** The most commands an extension's manifest is read with: Chrome sets no limit, a manifest does. */
export const MAX_COMMANDS = 100;

/**
 * A command of an extension's (`commands` in its manifest), as the page of
 * its keyboard shortcuts shows it (decision 0179). `shortcut`: the keys the
 * person or the extension's suggestion gave it, as Chrome writes them
 * (`shortcutText`), or none. `global`: it works while the browser is not in
 * front too. `action`: it presses the extension's button, which only works
 * in the browser, and has no description of its own.
 */
export const ExtensionCommand = Schema.Struct({
  name: Text(256),
  description: Text(1024),
  shortcut: Schema.NullOr(Text(64)),
  global: Schema.Boolean,
  action: Schema.Boolean,
});
export type ExtensionCommand = typeof ExtensionCommand.Type;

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
 * - `button`: it runs and has a toolbar button (`ExtensionButtons`).
 * - `commands`: its keyboard shortcuts (`ExtensionCommand`).
 * - `siteAccess`: where the person lets it read and change sites (decision
 *   0180); `siteAccessFixed`: it was loaded from a folder whose manifest
 *   has no `key`, so its id comes from the folder, and a copy with its
 *   sites narrowed would be another extension: it reaches every site it
 *   asks for, the blocked ones too.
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
  button: Schema.Boolean,
  /**
   * How many errors it has reported since the app started, or since the
   * person cleared them (`ExtensionError`); the list is read apart, on the
   * page that shows it. An app before them sends none.
   */
  errors: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(0)),
  ),
  commands: Schema.Array(ExtensionCommand).check(Schema.isMaxLength(MAX_COMMANDS)),
  siteAccess: BrowserExtensionSiteAccess,
  siteAccessFixed: Schema.Boolean,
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
 * from the store, or why the last one could not be. `blockedSites`: the
 * sites the person allows no extension on (decision 0180).
 */
export const DesktopExtensions = Schema.Struct({
  unavailable: Schema.NullOr(Schema.Literal("no-sandbox")),
  extensions: Schema.Array(DesktopExtension).check(Schema.isMaxLength(200)),
  blockedSites: Schema.Array(BrowserExtensionSite).check(
    Schema.isMaxLength(MAX_BROWSER_EXTENSION_SITES),
  ),
  review: Schema.NullOr(ExtensionReview),
  adding: Schema.NullOr(
    Schema.Union([
      Schema.TaggedStruct("fetching", {}),
      Schema.TaggedStruct("failed", { reason: ExtensionAddFailure }),
    ]),
  ),
});
export type DesktopExtensions = typeof DesktopExtensions.Type;

/**
 * The extensions' site access on one tab's page (decision 0180), as the
 * extensions menu shows it. `site`: the page's site, its scheme and host,
 * or `null` on a page that is none (an extension's, the browser's own).
 * `reload`: the person changed site access since the page loaded, which
 * it takes once it loads again. For each extension that runs: whether it
 * can read and change the page as it is loaded now (`reaches`), and what
 * the person lets it: every site (`all`), this one among theirs (`site`),
 * or not this one (`no`).
 */
export const ExtensionSitesHere = Schema.Struct({
  site: Schema.NullOr(BrowserExtensionSite),
  reload: Schema.Boolean,
  extensions: Schema.Array(
    Schema.Struct({
      extension: BrowserExtensionId,
      reaches: Schema.Boolean,
      allowed: Schema.Literals(["all", "site", "no"]),
    }),
  ).check(Schema.isMaxLength(200)),
});
export type ExtensionSitesHere = typeof ExtensionSitesHere.Type;

/**
 * The site the person typed, as extensions' site access keeps one, or
 * `null` for text that names none. A host alone is on `http` and `https`
 * both; `*.` before it, or Chrome's `[*.]`, takes the hosts under it too; a
 * scheme, `http://` or `https://`, and a port are kept; a path is refused,
 * as a site has none.
 */
export const siteFromInput = (input: string): BrowserExtensionSite | null => {
  const text = input.trim().toLowerCase();
  const split = text.indexOf("://");
  const scheme = split === -1 ? "*" : text.slice(0, split);
  if (scheme !== "*" && scheme !== "http" && scheme !== "https") return null;
  let rest = split === -1 ? text : text.slice(split + 3);
  if (rest.endsWith("/*")) rest = rest.slice(0, -2);
  else if (rest.endsWith("/")) rest = rest.slice(0, -1);
  if (rest.includes("/")) return null;
  const under = rest.startsWith("[*.]") || rest.startsWith("*.");
  const named = rest.startsWith("[*.]") ? rest.slice(4) : under ? rest.slice(2) : rest;
  if (named === "" || [..."*?#@\\ "].some((character) => named.includes(character))) return null;
  const parsed = URL.parse(`http://${named}/`);
  if (parsed === null || parsed.hostname === "" || parsed.username !== "" || parsed.password !== "")
    return null;
  // The port as typed: an address names its scheme's own as none, which a site on both would lose.
  const colon = named.lastIndexOf(":");
  const port = colon > named.lastIndexOf("]") ? named.slice(colon) : "";
  if (port === ":") return null;
  const site = `${scheme}://${under ? "*." : ""}${parsed.hostname}${port}/*`;
  return Schema.is(BrowserExtensionSite)(site) ? site : null;
};

/** A site as the person reads it: no path, and no scheme where it is both. */
export const siteShown = (site: BrowserExtensionSite): string => {
  const bare = site.endsWith("/*") ? site.slice(0, -2) : site;
  return bare.startsWith("*://") ? bare.slice(4) : bare;
};

/** The longest a button's icon is, as a PNG's data URL: one of 32 pixels square is far less. */
const MAX_BUTTON_ICON = 200_000;

/**
 * An extension's toolbar button, as it shows on one tab (decision 0178):
 * what the extension set there, over what it set for every tab, over its
 * manifest's. `badgeColor` and `badgeTextColor` are CSS colors (`null`:
 * Chrome's own, white); `icon` a PNG's data URL; `popup` the address of the
 * page a press opens, `""` for none, where a press tells the extension;
 * `enabled` is false when the extension turned its button off there.
 */
export const ExtensionButton = Schema.Struct({
  extension: BrowserExtensionId,
  title: Text(1024),
  badge: Text(16),
  badgeColor: Text(64),
  badgeTextColor: Schema.NullOr(Text(64)),
  icon: Schema.NullOr(Text(MAX_BUTTON_ICON).check(Schema.isStartingWith("data:image/png;base64,"))),
  popup: Text(2048),
  enabled: Schema.Boolean,
});
export type ExtensionButton = typeof ExtensionButton.Type;

/** The extensions' toolbar buttons, as they show on one tab. */
export const ExtensionButtons = Schema.Array(ExtensionButton).check(Schema.isMaxLength(200));
export type ExtensionButtons = typeof ExtensionButtons.Type;

/**
 * A press on the button of `extension`, which shows no popup, on the tab
 * `tab` (`extensionTab`): the extension hears it, as its `onClicked`.
 */
export const ExtensionPress = Schema.Struct({
  extension: BrowserExtensionId,
  tab: Schema.Int,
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
const Pixels = Schema.Finite.check(Schema.isBetween({ minimum: -100_000, maximum: 100_000 }));

/**
 * Where the browser window's page draws its side panel's page
 * (`chrome.sidePanel`), in the page's CSS pixels: `bounds` is `null` when it
 * shows none. While something of the window lies over it (`covered`), as
 * over the tab (`BrowserPlacement`), the page draws a still picture of it
 * instead (`ExtensionPanelStill`).
 */
export const ExtensionPanelPlacement = Schema.Struct({
  bounds: Schema.NullOr(Schema.Struct({ x: Pixels, y: Pixels, width: Pixels, height: Pixels })),
  covered: Schema.Boolean,
});
export type ExtensionPanelPlacement = typeof ExtensionPanelPlacement.Type;

/** A still picture of `extension`'s side panel, as an image's data URL, while the page covers it. */
export const ExtensionPanelStill = Schema.Struct({
  extension: BrowserExtensionId,
  image: Schema.String.check(Schema.isStartingWith("data:image/"), Schema.isMaxLength(20_000_000)),
});
export type ExtensionPanelStill = typeof ExtensionPanelStill.Type;
