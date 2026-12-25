// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  AvatarChoice,
  BookmarkUrl,
  BotId,
  BrowserExtensionId,
  BrowserTabIcon,
  BrowserSite,
  BrowserExtensionSite,
  BrowserExtensionSiteAccess,
  BrowserFormOffer,
  BrowserLoginOffer,
  BrowserPasskey,
  BrowserTabRef,
  DeviceId,
  DeviceToken,
  FormKind,
  MAX_BROWSER_EXTENSION_SITES,
  MAX_SAVED_GROUP_TABS,
  parseUrl,
  Profile,
  SavedTabGroupId,
  ServerOrigin,
} from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { BrowserAddressBar, SearchEngineDraft, SearchEngineId } from "./search.ts";
import { BROWSER_SHORTCUTS } from "./shortcuts.ts";

// The desktop app's own browser (decision 0110), as its window shows it: the
// tabs the main process runs in views of the app, the person's commands on
// them, and where the window draws the tab in front. The server drives the
// same tabs over the page host link the main process keeps; what the bots
// are doing on a tab comes to the page from the server, not from here.

const Text = (max: number) => Schema.String.check(Schema.isMaxLength(max));
const Address = Text(8192);
const Percent = Schema.Int.check(Schema.isBetween({ minimum: 25, maximum: 500 }));
const Pixels = Schema.Finite.check(Schema.isBetween({ minimum: -100_000, maximum: 100_000 }));

/**
 * The server the main window's page is signed in to, which the browser
 * serves: its origin, and the device's id and token there. `null` signs the
 * browser out: the server no longer drives it.
 */
export const BrowserLink = Schema.NullOr(
  Schema.Struct({ server: ServerOrigin, deviceId: DeviceId, token: DeviceToken }),
);
export type BrowserLink = typeof BrowserLink.Type;

/**
 * A page the app draws in a tab in place of a site's: the bookmarks, the
 * history, the downloads, the site settings, the extensions, the search
 * engines, the
 * installed apps. It belongs to the tab's blank page, so going back to that
 * page
 * shows it again; the page the tab loads meanwhile stays the person's
 * to see.
 */
export const BrowserInternalPage = Schema.Literals([
  "bookmarks",
  "history",
  "downloads",
  "sites",
  "extensions",
  "search",
  "apps",
]);
export type BrowserInternalPage = typeof BrowserInternalPage.Type;

/**
 * A page the browser opens as it starts: a web page, `http:` or `https:`,
 * on a host with a dot or this machine's, with no space in it.
 */
export const StartupPage = Text(2048).check(
  Schema.isPattern(/^\S+$/),
  Schema.makeFilter(
    (url: string) =>
      Option.exists(
        parseUrl(url),
        (parsed) =>
          (parsed.protocol === "http:" || parsed.protocol === "https:") &&
          (parsed.hostname.includes(".") || parsed.hostname === "localhost"),
      ) || "an http or https address",
  ),
);

/** The most pages the browser opens as it starts. */
export const MAX_STARTUP_PAGES = 20;

/**
 * What the browser shows as the app starts, as Chrome's "On startup":
 * the windows and tabs it had (`continue`), a new tab (`newTab`), or the
 * pages the person listed (`pages`), a new tab when they listed none. The
 * last two keep the last run's windows among what was closed, to open again.
 */
export const BrowserStartup = Schema.Union([
  Schema.TaggedStruct("continue", {}),
  Schema.TaggedStruct("newTab", {}),
  Schema.TaggedStruct("pages", {
    pages: Schema.Array(StartupPage).check(Schema.isMaxLength(MAX_STARTUP_PAGES)),
  }),
]);
export type BrowserStartup = typeof BrowserStartup.Type;

/**
 * One of the browser's windows (decision 0142), for as long as it holds a
 * tab, open on the screen or put away; never one of another launch's.
 */
export const BrowserWindowId = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)).pipe(
  Schema.brand("BrowserWindowId"),
);
export type BrowserWindowId = typeof BrowserWindowId.Type;

/**
 * What kind of window it is (decision 0169). `shared`: its tabs are in the
 * partition the bots share, with the person's sign-ins. `private`: its tabs
 * share one partition kept in memory with every other private window's,
 * which no bot sees, and which is forgotten as the last private window
 * closes. A tab stays in windows of its own kind.
 */
export const BrowserWindowKind = Schema.Literals(["shared", "private"]);
export type BrowserWindowKind = typeof BrowserWindowKind.Type;

/**
 * What a site asks to use, and the person decides once for it: the camera,
 * the microphone, where the computer is, notifications, what the clipboard
 * holds, MIDI devices, windows on all the person's displays, and whether the
 * person is using the computer. A screen and a device are chosen each time
 * instead (`SitePrompt`).
 */
export const AskedPermission = Schema.Literals([
  "camera",
  "microphone",
  "location",
  "notifications",
  "clipboard",
  "midi",
  "windows",
  "idle",
]);
export type AskedPermission = typeof AskedPermission.Type;

/**
 * What a site may be allowed: what it asks for, and what it never asks
 * about, which it has none of until the person allows it: `popups`, the
 * windows no one's click led, and `unsecured`, to open with no secure
 * connection, for a site that gives none.
 */
export const SitePermission = Schema.Literals([...AskedPermission.literals, "popups", "unsecured"]);
export type SitePermission = typeof SitePermission.Type;

/** The person's decision for a site: it may, or it may not. A site with none asks. */
export const SiteDecision = Schema.Literals(["allow", "block"]);
export type SiteDecision = typeof SiteDecision.Type;

export const SiteRule = Schema.Struct({ permission: SitePermission, decision: SiteDecision });
export type SiteRule = typeof SiteRule.Type;

/** The scheme of a link another app opens, as `zoommtg`: without its colon. */
export const AppScheme = Text(64).check(Schema.isMinLength(2));
export type AppScheme = typeof AppScheme.Type;

/**
 * A site as its settings show it: its origin, which the decisions are for;
 * the site the person signs out of to clear its data (`BrowserSite`); what
 * the person decided for it; and the schemes whose links it opens in their
 * app without asking (decision 0166).
 */
export const SiteSettings = Schema.Struct({
  origin: Address,
  site: BrowserSite,
  rules: Schema.Array(SiteRule).check(Schema.isMaxLength(SitePermission.literals.length)),
  /** An app before them sends none. */
  apps: Schema.Array(AppScheme)
    .check(Schema.isMaxLength(32))
    .pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
});
export type SiteSettings = typeof SiteSettings.Type;

/** A kind of device a site may ask to connect to, chosen by the person each time. */
export const SiteDevice = Schema.Literals(["hid", "usb", "serial"]);
export type SiteDevice = typeof SiteDevice.Type;

/** What a page captures of the person's machine: the dots its tab shows. */
export const BrowserCapture = Schema.Literals(["camera", "microphone", "screen"]);
export type BrowserCapture = typeof BrowserCapture.Type;

/** One of the things a chooser lists: a screen, a window, a device. */
export const SiteChoice = Schema.Struct({
  id: Text(256),
  name: Text(256),
  /** For a screen's chooser: a whole screen, or one window. */
  kind: Schema.optionalKey(Schema.Literals(["screen", "window"])),
});
export type SiteChoice = typeof SiteChoice.Type;

/** A certificate of the person's that a site may be sent to identify them: its fingerprint, as its id. */
export const CertificateChoice = Schema.Struct({
  id: Text(256),
  /** Whom it names: its subject's common name, or its whole subject. */
  subject: Text(256),
  /** Who issued it. */
  issuer: Text(256),
  /** When it expires, in milliseconds since the epoch. */
  expires: Schema.Int,
});
export type CertificateChoice = typeof CertificateChoice.Type;

/**
 * What the site in a tab asks of the person, under the toolbar: to use some
 * of `AskedPermission`, to see a screen or a window they choose, to connect
 * to a device they choose, or to be sent a certificate of theirs that
 * identifies them; or, over the page, to open a link in another app (`app`:
 * the app's name, and whether the site may be told to open such links
 * always, which only a secure origin may). A tab a bot is on is never asked
 * to use anything; a certificate is asked of the person on any tab, since
 * only they can answer.
 */
export const SitePrompt = Schema.Struct({
  id: Text(64),
  origin: Address,
  ask: Schema.Union([
    Schema.TaggedStruct("use", {
      permissions: Schema.NonEmptyArray(AskedPermission).check(
        Schema.isMaxLength(AskedPermission.literals.length),
      ),
    }),
    Schema.TaggedStruct("screen", {
      choices: Schema.Array(SiteChoice).check(Schema.isMaxLength(100)),
    }),
    Schema.TaggedStruct("device", {
      device: SiteDevice,
      choices: Schema.Array(SiteChoice).check(Schema.isMaxLength(100)),
    }),
    Schema.TaggedStruct("certificate", {
      choices: Schema.Array(CertificateChoice).check(
        Schema.isMinLength(1),
        Schema.isMaxLength(100),
      ),
    }),
    Schema.TaggedStruct("app", {
      app: Text(256),
      scheme: Text(256),
      always: Schema.Boolean,
    }),
  ]),
});
export type SitePrompt = typeof SitePrompt.Type;

/**
 * How the person answers a prompt: allowed or blocked for the site, not
 * now, the one chosen, or the link opened in its app, and whether the site
 * opens such links without asking from now on. For a certificate, `block`
 * sends none.
 */
export const SiteAnswer = Schema.Union([
  Schema.TaggedStruct("allow", {}),
  Schema.TaggedStruct("block", {}),
  Schema.TaggedStruct("dismiss", {}),
  Schema.TaggedStruct("choose", { choice: Text(256) }),
  Schema.TaggedStruct("open", { always: Schema.Boolean }),
]);
export type SiteAnswer = typeof SiteAnswer.Type;

/**
 * The app's offer to save a login the person sent in a tab (decision 0114):
 * the page's origin and the user name, never the password, which stays in
 * the main process until the server takes it.
 */
export const DesktopLoginOffer = Schema.Struct({
  id: BrowserLoginOffer,
  origin: Address,
  username: Text(1_000),
});
export type DesktopLoginOffer = typeof DesktopLoginOffer.Type;

/**
 * A site, or the proxy, asking for a user name and password over HTTP in a
 * tab (decision 0162), while it waits for the person: Chrome's "Sign in"
 * dialog. A site's names its origin, which the person's logins are offered
 * for; a proxy's, its host and port.
 */
export const DesktopSiteSignIn = Schema.Union([
  Schema.TaggedStruct("site", { id: Text(64), origin: Address }),
  Schema.TaggedStruct("proxy", { id: Text(64), host: Text(300) }),
]);
export type DesktopSiteSignIn = typeof DesktopSiteSignIn.Type;

/**
 * What a tab's page has the person answer before it goes on: its `alert` or
 * its `confirm`, in the page's own words (`message`), or, for a page that
 * holds work not saved, whether to `leave` it or `reload` it, which no page
 * words itself. `site` is the host of the one that speaks, empty for one of
 * none, and `embedded` when it is not the page itself but a frame within it
 * of another site, or of none.
 */
export const DesktopPageDialog = Schema.Struct({
  id: Text(64),
  kind: Schema.Literals(["alert", "confirm", "leave", "reload"]),
  site: Text(300),
  embedded: Schema.Boolean,
  message: Text(5_000),
});
export type DesktopPageDialog = typeof DesktopPageDialog.Type;

/**
 * The app's offer to save an address the person sent in a tab (decision
 * 0144): the page's origin and the line that names the address, as the list
 * under a field would; its values stay in the main process until the server
 * takes them.
 */
export const DesktopFormOffer = Schema.Struct({
  id: BrowserFormOffer,
  origin: Address,
  label: Text(300),
});
export type DesktopFormOffer = typeof DesktopFormOffer.Type;

/**
 * Whether the person may go on to a site whose certificate this browser
 * could not trust, as Chrome's "Proceed to the site (unsafe)" lets them:
 * `offered`; not for a site that asks to be reached securely alone (`hsts`,
 * HTTP Strict Transport Security), nor while a bot is on the tab (`botOn`),
 * since a bot never goes past one; `checking` until the browser knows.
 */
export const CertificateProceed = Schema.Literals(["checking", "offered", "hsts", "botOn"]);
export type CertificateProceed = typeof CertificateProceed.Type;

/**
 * A site installed as an app (decision 0175): its id, made from its web app
 * manifest's own id, so the same app installed again is the same app.
 */
export const BrowserAppId = Schema.String.check(Schema.isPattern(/^[0-9a-f]{32}$/)).pipe(
  Schema.brand("BrowserAppId"),
);
export type BrowserAppId = typeof BrowserAppId.Type;

/** The longest name an installed app takes. */
export const MAX_APP_NAME = 100;

/** A color as `#rrggbb`. */
const HexColor = Schema.String.check(Schema.isPattern(/^#[0-9a-f]{6}$/));

/**
 * A site installed as an app (decision 0175), as its window and the Apps page
 * show it: its name, where it opens, the addresses it holds (`scope`), the
 * color its window's title bar takes, and its icon.
 */
export const DesktopWebApp = Schema.Struct({
  id: BrowserAppId,
  name: Text(MAX_APP_NAME).check(Schema.isMinLength(1)),
  start: Address,
  scope: Address,
  color: Schema.NullOr(HexColor),
  icon: Schema.NullOr(BrowserTabIcon),
});
export type DesktopWebApp = typeof DesktopWebApp.Type;

/**
 * What a tab's page is as an app: one the person can install, under the
 * name its manifest gives; or one of an installed app, which can open in
 * the app's own window.
 */
export const DesktopTabWebApp = Schema.Union([
  Schema.TaggedStruct("installable", { name: Text(MAX_APP_NAME).check(Schema.isMinLength(1)) }),
  Schema.TaggedStruct("installed", { app: BrowserAppId }),
]);
export type DesktopTabWebApp = typeof DesktopTabWebApp.Type;

/**
 * Another browser on the computer a tab's page can go on in (decision 0177):
 * the person's Chrome, else Edge, else the system's default browser.
 */
export const OtherBrowser = Schema.Literals(["chrome", "edge", "default"]);
export type OtherBrowser = typeof OtherBrowser.Type;

/** The most apps the person can install: past it, one is uninstalled first. */
export const MAX_APPS = 100;

/** A group of tabs in the strip, as the person names it (`DesktopTabGroup`). */
export const TabGroupId = Text(64).check(Schema.isMinLength(1));
export type TabGroupId = typeof TabGroupId.Type;

/** A group's color: one of the bots' colors, so a bot's group can wear its own. */
export const TabGroupColor = AvatarChoice.fields.color;
export type TabGroupColor = typeof TabGroupColor.Type;

/** The longest name a group of tabs takes. */
export const MAX_TAB_GROUP_TITLE = 64;

/**
 * A group of tabs, as Chrome's: a name, which may be empty, and a color, on
 * a chip before its tabs, which sit together in the strip. A collapsed group
 * shows its chip alone.
 */
export const DesktopTabGroup = Schema.Struct({
  id: TabGroupId,
  title: Text(MAX_TAB_GROUP_TITLE),
  color: TabGroupColor,
  collapsed: Schema.Boolean,
  /**
   * The saved group it is (decision 0174), which its window's page keeps in
   * step with it while it is open; `null` for a group not saved. No two
   * groups open are the same saved one. Kept with the session, and absent
   * from one an earlier version kept.
   */
  saved: Schema.NullOr(SavedTabGroupId).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
});
export type DesktopTabGroup = typeof DesktopTabGroup.Type;

/** The longest artwork a tab's media carries, as its address: a small JPEG. */
const MAX_MEDIA_ARTWORK_LENGTH = 24_000;
/** What the page shows for what plays (its Media Session artwork), drawn small as a JPEG. */
export const MediaArtwork = Schema.String.check(
  Schema.isStartingWith("data:image/jpeg;base64,"),
  Schema.isMaxLength(MAX_MEDIA_ARTWORK_LENGTH),
);
export type MediaArtwork = typeof MediaArtwork.Type;
const Seconds = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1e9 }));

/**
 * Where what plays is in its length, as read at `at` (ms since the epoch),
 * moving at `rate` while it plays: what the media list's bar draws, and goes on
 * drawing as time passes.
 */
export const MediaPosition = Schema.Struct({
  time: Seconds,
  duration: Seconds,
  /** How fast it moves on now: 0 while it is paused. */
  rate: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 16 })),
  at: Schema.Finite,
});
export type MediaPosition = typeof MediaPosition.Type;

/**
 * A page's audio or video, once some has played on it, as the media list
 * shows it: whether it plays now and whether a video of it can go in picture
 * in picture, and what the page says plays (its Media Session metadata).
 */
export const TabMedia = Schema.Struct({
  playing: Schema.Boolean,
  video: Schema.Boolean,
  /** What the page calls what plays; empty when it says nothing. */
  title: Text(1024),
  /** Who made it, as the page says; empty when it says nothing. */
  artist: Text(1024),
  artwork: Schema.NullOr(MediaArtwork),
  /** Where it is, for one that has an end: none for a live stream. */
  position: Schema.NullOr(MediaPosition),
});
export type TabMedia = typeof TabMedia.Type;

/**
 * The browser's home, as Chrome's: whether the bar shows a home button, off
 * until the person turns it on, and the page home is, a new tab's (`null`)
 * or an address they gave. `Alt+Home` (`⇧⌘H` on a Mac) goes there either way.
 */
export const BrowserHome = Schema.Struct({ button: Schema.Boolean, page: Schema.NullOr(Address) });
export type BrowserHome = typeof BrowserHome.Type;

/**
 * Caret browsing, as Chrome's: a movable cursor in every tab's page, which
 * the person turns on or off with F7, and whether turning it on asks first
 * (off once they ticked "Don't ask again").
 */
export const BrowserCaret = Schema.Struct({ on: Schema.Boolean, ask: Schema.Boolean });
export type BrowserCaret = typeof BrowserCaret.Type;

/** A tab, as the app's windows draw it. */
/**
 * Where a tab's developer tools are, as Chrome's dock sides: beside its page
 * on the right or the left, under it, or in a window of their own.
 */
export const DevToolsDock = Schema.Literals(["right", "bottom", "left", "undocked"]);
export type DevToolsDock = typeof DevToolsDock.Type;

/** The fewest CSS pixels docked developer tools, or the page beside them, keep. */
export const DEVTOOLS_MIN = 160;

/**
 * The docked developer tools' size, the same for every tab, as Chrome keeps
 * it: their width beside the page, and their height under it.
 */
export const DevToolsSize = Schema.Struct({
  width: Schema.Finite.check(Schema.isBetween({ minimum: DEVTOOLS_MIN, maximum: 100_000 })),
  height: Schema.Finite.check(Schema.isBetween({ minimum: DEVTOOLS_MIN, maximum: 100_000 })),
});
export type DevToolsSize = typeof DevToolsSize.Type;

/** How many blocked pop-ups a tab lists, as Chromium's `PopupBlockerTabHelper`: more are blocked unlisted. */
export const MAX_BLOCKED_POPUPS = 25;

/**
 * A pop-up a page was not let open: `url` is empty for one that cannot be opened after all, as one
 * the page meant to write into itself, or one it sends a form to.
 */
export const BlockedPopup = Schema.Struct({ id: Text(64), url: Address });
export type BlockedPopup = typeof BlockedPopup.Type;

export const DesktopBrowserTab = Schema.Struct({
  ref: BrowserTabRef,
  /** Empty for a new tab that has not loaded a page. */
  url: Address,
  title: Text(1024),
  loading: Schema.Boolean,
  /**
   * Loading, and the site has not answered yet (Chromium's waiting state):
   * the tab shows its throbber alone, without the site's icon.
   */
  waiting: Schema.Boolean,
  canGoBack: Schema.Boolean,
  canGoForward: Schema.Boolean,
  /** The page's zoom, which holds for its whole site. */
  zoom: Percent,
  /** A tab of a private window: no bot sees it, and nothing of it is kept. */
  private: Schema.Boolean,
  /** A bot is typing a saved login into it: the page shows as a still, and takes no input. */
  held: Schema.Boolean,
  /**
   * The address the tab is opening, until its page arrives or the opening
   * fails: one the person typed or a bot asked for. A page's own link keeps
   * the address of the page that is there, as Chromium does, so a page cannot
   * name a site it is not.
   */
  pending: Schema.NullOr(Address),
  /**
   * The page failed to load: the address it was going to, and Chromium's
   * network error (`code`, negative, and its name, as `ERR_CONNECTION_REFUSED`).
   * `proceed`, for a certificate error, says whether the person may go on to
   * the site anyway (`CertificateProceed`); `null` for any other error.
   * `unsecured`: the site gave no secure connection, and its page waits for the person to go on
   * to it without one, which the `unsecured` permission allows.
   */
  failed: Schema.NullOr(
    Schema.Struct({
      url: Address,
      code: Schema.Int,
      error: Text(256),
      proceed: Schema.NullOr(CertificateProceed),
      unsecured: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
    }),
  ),
  /**
   * The page came past a certificate error the person chose to go past:
   * the bar says the site is not secure, as for one that failed.
   */
  unsafe: Schema.Boolean,
  /**
   * Its page's process went, which the person did not ask for: the tab
   * keeps its place, its address and its title, with no page, until it is
   * reloaded, its page opened again in a process of its own, or closed.
   */
  crashed: Schema.Boolean,
  /**
   * It sleeps: it has no page until it is used, to give back the memory of one
   * unused for hours, or as the last run left it. It shows as it did.
   */
  asleep: Schema.Boolean,
  /** The app's own page the tab shows, while it is on its blank page; `null` for a site or a new tab. */
  internal: Schema.NullOr(BrowserInternalPage),
  /** Kept first in the strip, drawn as its icon alone; closing it takes its menu, never a key. */
  pinned: Schema.Boolean,
  /** The group it is in, whose tabs sit together; never a pinned tab's. */
  group: Schema.NullOr(TabGroupId),
  /** The page is playing sound now, muted or not. */
  audible: Schema.Boolean,
  /** The person muted the tab: no sound of its page is heard. */
  muted: Schema.Boolean,
  /**
   * The page's audio or video, once some has played on it: whether it plays
   * now, and whether a video of it can go in picture in picture. Gone as the
   * tab goes to another page.
   */
  media: Schema.NullOr(TabMedia),
  /**
   * Reader mode: `available` on a page that reads as an article, `on` while
   * the tab shows that article over the page.
   */
  reader: Schema.Literals(["unavailable", "available", "on"]),
  /** Where its developer tools are, while they are open. */
  devTools: Schema.NullOr(DevToolsDock),
  /** Its site's icon, once the page named one the browser could draw. */
  icon: Schema.NullOr(BrowserTabIcon),
  /** What the site in it asks the person now; never while a bot is on it. */
  asking: Schema.NullOr(SitePrompt),
  /** What its page captures now: since the person let it, until the page goes. */
  using: Schema.Array(BrowserCapture).check(Schema.isMaxLength(BrowserCapture.literals.length)),
  /** The site it shows and what the person decided for it; `null` on a page of no site. */
  site: Schema.NullOr(SiteSettings),
  /** A bot is on it (decision 0112): its site is refused what only the person may let it use. */
  botOn: Schema.Boolean,
  /** The offer to save a login the person sent there, while it waits for an answer. */
  loginOffer: Schema.NullOr(DesktopLoginOffer),
  /** The offer to save an address the person sent there, while it waits for an answer. */
  formOffer: Schema.NullOr(DesktopFormOffer),
  /**
   * The offer to save a card the person sent there (decision 0146), while it
   * waits for an answer: apart from an address's, which a page before cards
   * would name as one. An app before it sends none.
   */
  cardOffer: Schema.NullOr(DesktopFormOffer).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(null)),
  ),
  /**
   * The page's request for a passkey or a security key while it waits, where
   * the app draws the prompt for it (decision 0145): never on Windows,
   * whose own dialog shows. On a bot's tab too: only the person can answer.
   */
  passkey: Schema.NullOr(
    Schema.Struct({ use: BrowserPasskey.fields.use, site: BrowserPasskey.fields.site }),
  ),
  /** The sign-in a site or the proxy asks for over HTTP, while it waits for the person. */
  signIn: Schema.NullOr(DesktopSiteSignIn),
  /** What its page waits for the person to answer. An app before it drew these itself sends none. */
  dialog: Schema.NullOr(DesktopPageDialog).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(null)),
  ),
  /**
   * The tab's id as the extensions know it (`chrome.tabs`), which their
   * toolbar buttons' state is kept by; `null` for a private tab, which no
   * extension sees.
   */
  extensionTab: Schema.NullOr(Schema.Int),
  /**
   * The page as an app (decision 0175): `null` for a private tab, and for a
   * page that is no app's. An app before installed apps sends none.
   */
  webApp: Schema.NullOr(DesktopTabWebApp).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
  /**
   * Its page's protected video could not play because of this build, and
   * the browser that `openElsewhere` opens it in (decision 0177); `null`
   * otherwise, and always while a bot is on it. An app before it sends none.
   */
  otherBrowser: Schema.NullOr(OtherBrowser).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(null)),
  ),
  /** The pop-ups its page was not let open, the first blocked first. An app before it sends none. */
  blockedPopups: Schema.Array(BlockedPopup)
    .check(Schema.isMaxLength(MAX_BLOCKED_POPUPS))
    .pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
});
export type DesktopBrowserTab = typeof DesktopBrowserTab.Type;

/**
 * Where a download is. `paused`: the person paused it, or it waits for their
 * answer to a warning (`danger`). `interrupted`: it failed, or the app quit
 * while it came in; `resumable` says whether it can carry on from where it
 * stopped rather than start again.
 */
export const DownloadState = Schema.Literals([
  "progressing",
  "paused",
  "completed",
  "cancelled",
  "interrupted",
]);
export type DownloadState = typeof DownloadState.Type;

/**
 * Why a download waits for the person to keep it or discard it, as Chrome
 * warns: `file`, a type of file that runs code when opened; `insecure`, sent
 * over plain HTTP to a page that came over HTTPS.
 */
export const DownloadDanger = Schema.Literals(["file", "insecure"]);
export type DownloadDanger = typeof DownloadDanger.Type;

/**
 * A download, as the downloads bubble and page show it. `bot`: a bot's, which
 * the server takes into the bot's conversation; `tab` names the tab it came
 * from, so the page can say which bot was on it.
 */
export const DesktopDownload = Schema.Struct({
  id: Text(64),
  name: Text(1024),
  /** Where the file came from, after any redirect: what Copy link copies. */
  url: Address,
  received: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  /** 0 when the site did not say. */
  total: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  /** How fast it comes in now, in bytes a second; 0 when it does not. */
  speed: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  state: DownloadState,
  /** What it waits for the person to keep or discard it for; `null` when nothing. */
  danger: Schema.NullOr(DownloadDanger),
  /** An interrupted one can carry on from where it stopped (Resume), not only start again (Retry). */
  resumable: Schema.Boolean,
  by: Schema.Literals(["person", "bot"]),
  tab: Schema.NullOr(BrowserTabRef),
  /** When it began, in milliseconds since the epoch. */
  at: Schema.Int,
  /**
   * In the person's downloads folder, theirs to open: what they downloaded,
   * and a bot's file too large for the server.
   */
  inDownloads: Schema.Boolean,
});
export type DesktopDownload = typeof DesktopDownload.Type;

/** The longest name the person gives a window. */
export const MAX_WINDOW_NAME = 100;

/**
 * One of the browser's windows (decision 0142): its tabs in its strip's
 * order and the one in front, which it shows while it is open. `open`: on
 * the person's screen, or on its way there; otherwise put away, its tabs
 * still running for the bots on them. `focused`: the window the person is
 * using. `fills`: maximized, or filling the screen, so its tabs reach the
 * screen's top edge.
 */
export const DesktopBrowserWindow = Schema.Struct({
  id: BrowserWindowId,
  kind: BrowserWindowKind,
  /** The name the person gave it, as Chrome's "Name window": empty for none. */
  name: Text(MAX_WINDOW_NAME),
  tabs: Schema.Array(BrowserTabRef),
  /** The groups its tabs are in, in its strip's order. */
  groups: Schema.Array(DesktopTabGroup),
  front: Schema.NullOr(BrowserTabRef),
  /**
   * The tabs selected, in its strip's order, as Chrome's Ctrl and Shift
   * clicks select them: the tab in front and any others. A tab's menu, a
   * drag and Ctrl+W act on them together.
   */
  selected: Schema.Array(BrowserTabRef),
  open: Schema.Boolean,
  focused: Schema.Boolean,
  fills: Schema.Boolean,
  /**
   * What fills the screen: the window, as the person asked with `F11` or
   * the system's control (`window`), or the page of its tab in front, as a
   * video's full screen button does (`page`). An app before it sends none.
   */
  fullScreen: Schema.Literals(["no", "window", "page"]).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed("no" as const)),
  ),
  /**
   * The installed app whose window it is (decision 0175): one tab, under the
   * app's own title bar, with no tab strip; `null` for a window of the browser.
   */
  app: Schema.NullOr(BrowserAppId).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
  /**
   * A window a page opened at a size of its own, as a site's sign-in does:
   * one tab, under a bar that says its site, with no tab strip. An app before
   * it sends none.
   */
  popup: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
  /**
   * The extension whose side panel shows beside the tab in front
   * (`chrome.sidePanel`), or none; `panels`: those whose panel may show on
   * that tab, for the panel's menu. An app before them sends neither.
   */
  sidePanel: Schema.NullOr(BrowserExtensionId).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(null)),
  ),
  panels: Schema.Array(BrowserExtensionId)
    .check(Schema.isMaxLength(200))
    .pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
});
export type DesktopBrowserWindow = typeof DesktopBrowserWindow.Type;

/**
 * How a click selects a tab, as in Chrome: `only` it, alone, in front;
 * `toggle` it in or out of the tabs selected (Ctrl, or ⌘ on a Mac), in front
 * when it goes in; `range`, every tab shown from the last one clicked to it
 * (Shift), in front; or `keep` the tabs selected and put it, one of them, in
 * front, as a press that may drag them all does.
 */
export const TabSelection = Schema.Literals(["only", "toggle", "range", "keep"]);
export type TabSelection = typeof TabSelection.Type;

/** One of the things the person closed that can be opened again (`DesktopClosed`). */
export const ClosedId = Text(64).check(Schema.isMinLength(1));
export type ClosedId = typeof ClosedId.Type;

/** A tab the person closed, as the lists of what was closed show it: the page it was on. */
export const DesktopClosedTab = Schema.Struct({
  /** Empty for a tab on one of the app's own pages (`internal`). */
  url: Address,
  title: Text(1024),
  icon: Schema.NullOr(BrowserTabIcon),
  internal: Schema.NullOr(BrowserInternalPage),
});
export type DesktopClosedTab = typeof DesktopClosedTab.Type;

/**
 * Something closed that can be opened again, as Chrome's recently closed
 * lists it: a tab; a group closed whole, with its name, its color and its
 * tabs; or a window put away with the tabs it holds.
 */
export const DesktopClosed = Schema.Union([
  Schema.TaggedStruct("tab", { id: ClosedId, tab: DesktopClosedTab }),
  Schema.TaggedStruct("group", {
    id: ClosedId,
    title: Text(MAX_TAB_GROUP_TITLE),
    color: TabGroupColor,
    tabs: Schema.Array(DesktopClosedTab).check(Schema.isMinLength(1)),
  }),
  Schema.TaggedStruct("window", {
    id: ClosedId,
    tabs: Schema.Array(DesktopClosedTab).check(Schema.isMinLength(1)),
  }),
]);
export type DesktopClosed = typeof DesktopClosed.Type;

/**
 * Where the person's downloads go: `folder`, the one they picked or the
 * system's downloads folder; and whether each asks where to save it first.
 */
export const DownloadSettings = Schema.Struct({
  folder: Text(4096),
  ask: Schema.Boolean,
});
export type DownloadSettings = typeof DownloadSettings.Type;

/**
 * The browser now, as one kind of window sees it: a private window's page
 * the private windows, and any other page the shared ones. `tabs`: every tab
 * of those windows, window by window, each in its strip's order; `windows`:
 * those windows, in the order they were made, which say which tab is in
 * which. `here`: the window whose page this is, `null` in any other of the
 * app's pages. `closed`: what was closed in a window of that kind and can be
 * opened again, the last closed first.
 * `downloads`: the recent ones the bubble lists, the latest first: every one
 * that has not ended, and those begun in the last day. `downloadsUnseen`: a
 * download began or ended since the person last had the bubble open.
 */
export const DesktopBrowserState = Schema.Struct({
  tabs: Schema.Array(DesktopBrowserTab),
  windows: Schema.Array(DesktopBrowserWindow),
  here: Schema.NullOr(BrowserWindowId),
  closed: Schema.Array(DesktopClosed),
  downloads: Schema.Array(DesktopDownload),
  downloadsUnseen: Schema.Boolean,
  /** Moves whenever a download is added, ends or is taken off the list, so the downloads page reads it again. */
  downloadList: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  downloadSettings: DownloadSettings,
  /** Moves whenever the history changes, so a page that lists it reads it again. */
  history: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  /** The sites the person decided something for, in the shared tabs: what the site settings list. */
  sites: Schema.Array(SiteSettings),
  /** How the address bar searches. */
  addressBar: BrowserAddressBar,
  /** The docked developer tools' size, which the page lays them out at. */
  devTools: DevToolsSize,
  /** The bar shows the home button (`BrowserHome`). An app before it sends none. */
  homeButton: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
  /** Caret browsing (`BrowserCaret`). An app before it sends none. */
  caret: BrowserCaret.pipe(Schema.withDecodingDefaultKey(Effect.succeed({ on: false, ask: true }))),
  /** The sites installed as apps (decision 0175), the one installed first first. */
  apps: Schema.Array(DesktopWebApp)
    .check(Schema.isMaxLength(MAX_APPS))
    .pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
});
export type DesktopBrowserState = typeof DesktopBrowserState.Type;

const OnTab = { tab: BrowserTabRef };
const OnDownload = { id: Text(64) };

/**
 * The most text a QR code is asked for, in characters: a code of version 40
 * at the lowest correction holds 2,953 bytes, and past this a code is too
 * dense for most cameras to read.
 */
export const MAX_QR_TEXT = 2_000;

/** An edit of a field, as its menu's rows make one. */
export const FieldEdit = Schema.Literals(["undo", "cut", "copy", "paste", "delete"]);
export type FieldEdit = typeof FieldEdit.Type;

/**
 * What the clipboard holds, as the address bar's menu names its paste: an
 * address ("Paste and go"), words ("Paste and search"), or no text. The text
 * itself stays with the main process.
 */
export const BrowserClipboard = Schema.Literals(["address", "words", "none"]);
export type BrowserClipboard = typeof BrowserClipboard.Type;

/** Where a screenshot goes: the clipboard, or a file the person picks. */
export const ScreenshotTo = Schema.Literals(["clipboard", "file"]);
export type ScreenshotTo = typeof ScreenshotTo.Type;
/** What the person does to a page's audio and video from the browser's controls. */
export const MediaAction = Schema.Literals(["play", "pause", "pictureInPicture"]);
export type MediaAction = typeof MediaAction.Type;
/** A tab's place in its window's strip, from 0, pinned tabs counted. */
const Index = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10_000 }));
/** A point in the page of the window that sends it, in its CSS pixels. */
const Point = Schema.Struct({ x: Pixels, y: Pixels });
/** A box in the page of the window that sends it, in its CSS pixels. */
const Box = Schema.Struct({ x: Pixels, y: Pixels, width: Pixels, height: Pixels });

/** The menu a window's page draws for the main process (`BrowserContextMenu`). */
const MenuId = Text(64);

/** A field's ask for the saved addresses, which the window's page answers (`BrowserAutofill`). */
const AutofillAsk = Text(64);

/**
 * What a field the person is in takes, as the list under it names: an
 * address, a card (`FormKind`), a login, or a new password, which the app
 * suggests (decision 0114).
 */
export const AutofillKind = Schema.Literals([...FormKind.literals, "login", "newPassword"]);
export type AutofillKind = typeof AutofillKind.Type;

/**
 * The colors and type of what the app draws over a tab, the list under a
 * field and a link's address at the foot of the page, from the window's
 * page, so it looks as the app's own menus do in its theme. Each is a CSS
 * value: a color, a font family, a length.
 */
const CssValue = Text(200).check(Schema.isPattern(/^[^<>{};\\]*$/));
export const OverlayLook = Schema.Struct({
  background: CssValue,
  foreground: CssValue,
  muted: CssValue,
  highlight: CssValue,
  highlightForeground: CssValue,
  border: CssValue,
  font: CssValue,
  radius: CssValue,
});
export type OverlayLook = typeof OverlayLook.Type;

/**
 * Where in J3 Browser's settings the person asked to be: their first page,
 * the sites that keep data, or the languages spelling is checked in.
 */
export const BrowserSettingsAt = Schema.Literals(["browser", "sites", "languages"]);
export type BrowserSettingsAt = typeof BrowserSettingsAt.Type;

/**
 * What the person asks of the browser: from its window's controls, and from
 * the main window's page, as its globe and a bot's tab do. Every command
 * that shows a tab opens the browser's window, or brings it forward.
 */
export const DesktopBrowserCommand = Schema.Union([
  /**
   * A new tab in front, at what was typed (an address or words to search), or
   * blank: in the window it is asked from, of that window's kind, beside
   * `beside` when given, or at `at`, as where a link is dropped between two
   * tabs: at that index of the window's tabs, in that group or none; asked
   * from another of the app's pages, in the shared window used last. `tab`:
   * the ref the window names it by, 128 random bits as a host mints one, so
   * its address takes what is typed for it at once, as Chrome's does after
   * Ctrl+T; what the window asks of that tab before it opens waits for it. A
   * ref some tab already has opens nothing.
   */
  Schema.TaggedStruct("open", {
    tab: Schema.optionalKey(BrowserTabRef),
    input: Schema.optionalKey(Text(8192)),
    beside: Schema.optionalKey(BrowserTabRef),
    at: Schema.optionalKey(Schema.Struct({ index: Index, group: Schema.NullOr(TabGroupId) })),
  }),
  /**
   * A new window of the browser, of `kind`, in front of the person: on what
   * `input` goes to, an address typed or words to search for, as Shift+Enter
   * in the address bar opens it, or on a new tab.
   */
  Schema.TaggedStruct("newWindow", {
    kind: BrowserWindowKind,
    input: Schema.optionalKey(Text(8192)),
  }),
  /**
   * The window it is asked from closes. A shared window's tabs are put away
   * with it, for the bots on them; a private window's close.
   */
  Schema.TaggedStruct("closeWindow", {}),
  /** Every window of `kind` closes, as `closeWindow` closes one. */
  Schema.TaggedStruct("closeWindows", { kind: BrowserWindowKind }),
  /**
   * Names the window it is asked from, as Chrome's "Name window": its title
   * on the screen and in the lists of windows. An empty name takes it off.
   */
  Schema.TaggedStruct("nameWindow", { name: Text(MAX_WINDOW_NAME) }),
  /**
   * Moves the tab to the window `to`, at `index` of its tabs or last, or to a
   * new window of its kind (`null`); in front there, the window brought
   * forward. A window of another kind does not take it.
   */
  Schema.TaggedStruct("moveToWindow", {
    ...OnTab,
    to: Schema.NullOr(BrowserWindowId),
    index: Schema.optionalKey(Index),
  }),
  /**
   * A tab dragged out of the strip of the window that sends it, which holds
   * the pointer until it goes up (`BrowserTabDragPhase`), with the tabs
   * selected with it, or its group whole when `group` is the group whose chip
   * was taken (`tab` its first tab then). `at`: where the pointer is, in that
   * page's CSS pixels, outside its window too. `anchor`: where in the window
   * the tab is dragged in the pointer stays, in the same pixels: on the tab as
   * it was taken. `grab`: where along the tab, or the chip, the pointer holds
   * it, in px from its start.
   */
  Schema.TaggedStruct("dragTab", {
    ...OnTab,
    group: Schema.NullOr(TabGroupId),
    phase: Schema.Literals(["out", "move", "drop", "cancel"]),
    at: Point,
    anchor: Point,
    grab: Pixels,
  }),
  Schema.TaggedStruct("close", OnTab),
  /** Several at once: the person is asked about each that holds work not saved in its turn. */
  Schema.TaggedStruct("closeTabs", {
    tabs: Schema.Array(BrowserTabRef).check(Schema.isMinLength(1)),
  }),
  /**
   * Opens again what was closed: `entry`, or the last thing closed. A tab
   * comes back with its pages to go back and forward to, where it was, pinned
   * or in its group as it was; a group, with its tabs; a window put away, open.
   */
  Schema.TaggedStruct("reopen", { entry: Schema.optionalKey(ClosedId) }),
  /**
   * Shows one of the app's own pages: the tab that already shows it, the new
   * tab in front, or a new tab. They are the shared windows' alone: asked
   * from a private window, the page opens in the shared window used last.
   */
  Schema.TaggedStruct("openPage", { page: BrowserInternalPage }),
  /** Puts the tab in front of its window, which opens for it or comes forward. */
  Schema.TaggedStruct("show", OnTab),
  /** Gives the tab's page the keys, from the window's own controls. */
  Schema.TaggedStruct("focusPage", OnTab),
  /** Turns caret browsing on or off in every tab, and sets whether turning it on asks first. */
  Schema.TaggedStruct("caret", BrowserCaret.fields),
  /** Selects the tab in its window's strip as a click does (`TabSelection`). */
  Schema.TaggedStruct("select", { ...OnTab, how: TabSelection }),
  /** What the person typed in the address bar: an address, or words to search. */
  Schema.TaggedStruct("go", { ...OnTab, input: Text(8192) }),
  /** Goes to what the clipboard holds, as the address bar's "Paste and go": an address, or words to search. */
  Schema.TaggedStruct("pasteAndGo", OnTab),
  /** An edit of the field focused in the window it is asked from, as its menu's rows make it. */
  Schema.TaggedStruct("editField", { edit: FieldEdit }),
  Schema.TaggedStruct("back", OnTab),
  Schema.TaggedStruct("forward", OnTab),
  /** Goes to the browser's home page (`BrowserHome`) in the tab. */
  Schema.TaggedStruct("home", OnTab),
  /** Goes to the entry at `index` of the tab's history (`BrowserTabHistory`), as its back and forward lists do. */
  Schema.TaggedStruct("goToEntry", { ...OnTab, index: Index }),
  /** Loads the page again, from the network alone when `skipCache`, as Chrome's Ctrl+Shift+R does. */
  Schema.TaggedStruct("reload", { ...OnTab, skipCache: Schema.optionalKey(Schema.Boolean) }),
  Schema.TaggedStruct("stop", OnTab),
  Schema.TaggedStruct("zoom", { ...OnTab, to: Schema.Literals(["in", "out", "reset"]) }),
  /** Finds `text` in the page, the next match (`forward`) or the one before. */
  Schema.TaggedStruct("find", { ...OnTab, text: Text(1024), forward: Schema.Boolean }),
  /**
   * Ends finding in the page. `closed`: the find box closed, so the match
   * found stays selected and the page has the keys, as Chrome's does;
   * otherwise its text was cleared, and the marks on the page go.
   */
  Schema.TaggedStruct("stopFinding", { ...OnTab, closed: Schema.Boolean }),
  /** Prints the page through the system's own print dialog, as Chrome's Ctrl+Shift+P does. */
  Schema.TaggedStruct("systemPrint", OnTab),
  /** Opens the page's developer tools, in a window of their own, or closes them. */
  Schema.TaggedStruct("devTools", OnTab),
  /** The tab's developer tools move to `dock`, and the next opened go there too. */
  Schema.TaggedStruct("devToolsDock", { ...OnTab, dock: DevToolsDock }),
  /** The docked developer tools' size, as the person left it dragging their edge. */
  Schema.TaggedStruct("devToolsSize", { size: DevToolsSize }),
  /** Ends a process of tabs the task manager listed: its tabs close, as a page that crashed does. */
  Schema.TaggedStruct("endProcess", { pid: Schema.Int.check(Schema.isGreaterThan(0)) }),
  /** Asks where to save the page as a PDF, and saves it there. */
  Schema.TaggedStruct("savePdf", OnTab),
  /**
   * The QR code of `text`, as a picture: copied, or saved where the person
   * picks, named for the page's site (`site`, empty for none).
   */
  Schema.TaggedStruct("qrCode", {
    text: Text(MAX_QR_TEXT).check(Schema.isMinLength(1)),
    site: Text(256),
    to: ScreenshotTo,
  }),
  /**
   * The system's share menu for the page, at `at` in the page of the window
   * that sends it: on a Mac, the only system Electron reaches it on.
   */
  Schema.TaggedStruct("share", { ...OnTab, at: Point }),
  /** Asks where to save the page, as a web page with its files or as one file, and saves it there. */
  Schema.TaggedStruct("savePage", OnTab),
  /** Opens the page's source in a new tab beside it. */
  Schema.TaggedStruct("viewSource", OnTab),
  /** The browser's window fills the screen, or stops filling it. */
  Schema.TaggedStruct("fullscreen", {}),
  // The downloads'. Each acts on the download `id` when it can, and is ignored otherwise.
  Schema.TaggedStruct("openDownload", OnDownload),
  Schema.TaggedStruct("showDownload", OnDownload),
  Schema.TaggedStruct("pauseDownload", OnDownload),
  Schema.TaggedStruct("resumeDownload", OnDownload),
  Schema.TaggedStruct("cancelDownload", OnDownload),
  /** Downloads the file again from its address, in place of one that failed or was cancelled. */
  Schema.TaggedStruct("retryDownload", OnDownload),
  /** The person keeps a download the browser warned about (`danger`): it carries on. */
  Schema.TaggedStruct("keepDownload", OnDownload),
  /** The person discards a download the browser warned about: it stops, and its file is deleted. */
  Schema.TaggedStruct("discardDownload", OnDownload),
  /** Takes a download that is no longer coming in off the list; its file stays. */
  Schema.TaggedStruct("removeDownload", OnDownload),
  /** The person drags a finished file out of the window it is asked from. */
  Schema.TaggedStruct("dragDownload", OnDownload),
  /** The person has the downloads bubble open, or just closed it: every download in it is seen. */
  Schema.TaggedStruct("seeDownloads", {}),
  /** Takes every download that is no longer coming in off the list; the files stay. */
  Schema.TaggedStruct("clearDownloads", {}),
  /** Asks the person for the folder downloads go to, over the window it is asked from. */
  Schema.TaggedStruct("chooseDownloadFolder", {}),
  /** Whether each download asks where to save it first. */
  Schema.TaggedStruct("askWhereToSave", { ask: Schema.Boolean }),
  /** Forgets the visit to `url`. */
  Schema.TaggedStruct("forgetVisit", { url: Address }),
  /** Forgets every visit to the site `url` is on. */
  Schema.TaggedStruct("forgetSite", { url: Address }),
  /**
   * Forgets what the browser kept of the person's browsing: the visits and
   * the downloads listed since `since` (milliseconds since the epoch; `null`
   * for all of them), the downloaded files staying, and the pages' cached
   * files, all of them. The sign-ins are the bots' too, and stay: Settings →
   * Browser lists them.
   */
  Schema.TaggedStruct("clearData", {
    since: Schema.NullOr(Schema.Int),
    history: Schema.Boolean,
    downloads: Schema.Boolean,
    cache: Schema.Boolean,
  }),
  /**
   * The person signs in where the tab's site or proxy asks (`signIn`), with
   * what they typed in the window: never a saved password, which the server
   * has the main process answer with.
   */
  Schema.TaggedStruct("answerSignIn", {
    ...OnTab,
    signIn: Text(64),
    username: Text(1_000),
    password: Text(10_000),
  }),
  /** The person cancelled the sign-in: the site gets no login, and shows its refusal. */
  Schema.TaggedStruct("cancelSignIn", { ...OnTab, signIn: Text(64) }),
  /** The person answered what the tab's page asked (`dialog`): OK, or leaving the page, when `accept`. */
  Schema.TaggedStruct("answerDialog", { ...OnTab, dialog: Text(64), accept: Schema.Boolean }),
  /** The person turned down the tab's offer to save a login. */
  Schema.TaggedStruct("dismissLoginOffer", { ...OnTab, offer: BrowserLoginOffer }),
  /**
   * The person picked a strong password from the list under the new password
   * field they are in: the app makes one and puts it there (decision 0114).
   */
  Schema.TaggedStruct("suggestPassword", OnTab),
  /** The person turned down the tab's offer to save an address. */
  Schema.TaggedStruct("dismissFormOffer", { ...OnTab, offer: BrowserFormOffer }),
  /**
   * The saved addresses for the field that asked as `ask` (`BrowserAutofill`),
   * as the lines that name them, for the app to list under it in `look`. The
   * app lists them while that field still has the person's focus, and
   * answers with the row they pick.
   */
  Schema.TaggedStruct("showAutofill", {
    ask: AutofillAsk,
    rows: Schema.Array(Text(300)).check(Schema.isMinLength(1), Schema.isMaxLength(50)),
    look: OverlayLook,
  }),
  /**
   * The app's menus' look now (`OverlayLook`), which the window's page sends
   * as it starts and each time its theme changes, for a link's address the
   * app shows at the foot of a tab's page.
   */
  Schema.TaggedStruct("overlayLook", { look: OverlayLook }),
  /**
   * The browser, as J3 Bots' globe and J3 Browser open it: the window used
   * last comes forward, restored if it was minimized, when one is open;
   * otherwise every window put away opens again with its tabs, each with the
   * one in front still in front, or a new window on a new tab when there is none.
   */
  Schema.TaggedStruct("openWindow", {}),
  /** Settings opens in the main window, at the browser's own. */
  Schema.TaggedStruct("settings", { at: BrowserSettingsAt }),
  // The tab strip's.
  /**
   * Puts the tab at `index` in the strip, in `group` or in none. A pinned tab
   * stays among the pinned, any other after them; a group's tabs stay together.
   * A tab selected with others takes them along, beside it in their order.
   */
  Schema.TaggedStruct("move", { ...OnTab, index: Index, group: Schema.NullOr(TabGroupId) }),
  Schema.TaggedStruct("pin", { ...OnTab, pinned: Schema.Boolean }),
  Schema.TaggedStruct("mute", { ...OnTab, muted: Schema.Boolean }),
  /** Plays or pauses the page's media, or puts its video in picture in picture or takes it out. */
  Schema.TaggedStruct("media", { ...OnTab, action: MediaAction }),
  /** Moves what plays on the page to `time` seconds in, as its bar is dragged. */
  Schema.TaggedStruct("mediaSeek", { ...OnTab, time: Seconds }),
  /** Reads every tab's media again, while the media list shows where each is. */
  Schema.TaggedStruct("readMedia", {}),
  /** Shows the page's article over it, or the page again. */
  Schema.TaggedStruct("reader", { ...OnTab, on: Schema.Boolean }),
  /** A new tab beside it, in front, on the same page, with the same pages to go back and forward to. */
  Schema.TaggedStruct("duplicate", OnTab),
  /** Closes the other tabs, but the pinned ones. */
  Schema.TaggedStruct("closeOthers", OnTab),
  /** Closes the tabs after it, but the pinned ones. */
  Schema.TaggedStruct("closeToRight", OnTab),
  /**
   * Puts the tab in `group`, last of it; or in a new group, whose editor
   * opens on it (`browserEditGroup`), when `group` is null.
   */
  Schema.TaggedStruct("groupTab", { ...OnTab, group: Schema.NullOr(TabGroupId) }),
  /** Takes the tab out of its group, beside it. */
  Schema.TaggedStruct("ungroupTab", OnTab),
  /**
   * Changes a group: its name, its color, or whether it is collapsed. A
   * collapsed group with the tab in front puts the next tab outside it in
   * front, or a new tab when there is none.
   */
  Schema.TaggedStruct("editGroup", {
    group: TabGroupId,
    title: Schema.optionalKey(Text(MAX_TAB_GROUP_TITLE)),
    color: Schema.optionalKey(TabGroupColor),
    collapsed: Schema.optionalKey(Schema.Boolean),
  }),
  /** Ends a group: its tabs stay where they are, in no group. */
  Schema.TaggedStruct("ungroup", { group: TabGroupId }),
  /** Closes every tab of a group, and the group with them. */
  Schema.TaggedStruct("closeGroup", { group: TabGroupId }),
  /**
   * Makes a group the saved group `saved`, once the server saved it, or no
   * saved group (`null`): what its window's page keeps in step with it. A
   * group open that was that saved group is no longer.
   */
  Schema.TaggedStruct("linkGroup", { group: TabGroupId, saved: Schema.NullOr(SavedTabGroupId) }),
  /**
   * Opens the saved group `saved` as a group of `urls`, named and colored as
   * it is: last of the window asking, or in a new window (`newWindow`), its
   * first tab in front.
   */
  Schema.TaggedStruct("openSavedGroup", {
    saved: SavedTabGroupId,
    title: Text(MAX_TAB_GROUP_TITLE),
    color: TabGroupColor,
    urls: Schema.Array(BookmarkUrl).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(MAX_SAVED_GROUP_TABS),
    ),
    newWindow: Schema.Boolean,
  }),
  /**
   * Moves a group whole, with its tabs in their order: to `index` of the
   * window `to`'s other tabs, or last, as its chip dragged along the strip
   * does; or to a new window (`null`), where its tab in front comes in front.
   */
  Schema.TaggedStruct("moveGroup", {
    group: TabGroupId,
    to: Schema.NullOr(BrowserWindowId),
    index: Schema.optionalKey(Index),
  }),
  /**
   * Opens the tab's own menu in the browser's window, at `at`: where the
   * pointer is, or under the tab for one opened from the keyboard.
   */
  Schema.TaggedStruct("tabMenu", { ...OnTab, at: Point }),
  /**
   * The person is done with the menu `menu` (`BrowserContextMenu`): `chosen`
   * is the row they picked, or `null` when they closed it.
   */
  Schema.TaggedStruct("contextMenu", { menu: MenuId, chosen: Schema.NullOr(Index) }),
  /** The person's answer to what the site in the tab asks (`SitePrompt`). */
  Schema.TaggedStruct("answerSite", { ...OnTab, prompt: Text(64), answer: SiteAnswer }),
  /**
   * The person goes on to the site of the tab's certificate error anyway: the
   * browser lets that certificate through for the site until the app quits.
   */
  Schema.TaggedStruct("proceedUnsafe", OnTab),
  /** Forgets the certificates the person let through for the tab's site, and loads its page again. */
  Schema.TaggedStruct("certificateWarnings", OnTab),
  /** The person cancels the passkey request the tab's page waits on: the page is told no. */
  Schema.TaggedStruct("endPasskey", OnTab),
  /**
   * Sets what `origin` may use; `resetSite` has it ask again. `tab` names
   * the private window's tab the decision is for, which the private windows
   * keep apart; `null` is for the shared tabs.
   */
  Schema.TaggedStruct("decideSite", {
    origin: Address,
    permission: SitePermission,
    decision: SiteDecision,
    tab: Schema.NullOr(BrowserTabRef),
  }),
  /** Opens the pop-up `popup` the tab's page was not let open, in front, beside the tab. */
  Schema.TaggedStruct("openPopup", { ...OnTab, popup: Text(64) }),
  /** Forgets every decision for `origin`, and its links: it asks again. `tab` as for `decideSite`. */
  Schema.TaggedStruct("resetSite", { origin: Address, tab: Schema.NullOr(BrowserTabRef) }),
  // The address bar's search engines.
  /** Words typed in the address bar go to `engine`. */
  Schema.TaggedStruct("setSearchEngine", { engine: SearchEngineId }),
  /** Adds the engine the person wrote in, or changes the one they added; none that is wrong. */
  Schema.TaggedStruct("saveSearchEngine", { engine: SearchEngineDraft }),
  /** Removes an engine the person added, unless it is the default. */
  Schema.TaggedStruct("removeSearchEngine", { engine: SearchEngineId }),
  /** Lets what is typed in the address bar go to the engine for its suggestions, or no longer. */
  Schema.TaggedStruct("setSearchSuggest", { on: Schema.Boolean }),
  /** Shows the whole address in the address bar, its scheme and `www.` too, or no longer. */
  Schema.TaggedStruct("setFullUrls", { on: Schema.Boolean }),
  /** `origin` asks again before it opens a link of `scheme` in its app. `tab` as for `decideSite`. */
  Schema.TaggedStruct("askSiteApp", {
    origin: Address,
    scheme: AppScheme,
    tab: Schema.NullOr(BrowserTabRef),
  }),
  // Installed apps' (decision 0175).
  /**
   * Installs the site of the tab's page as an app, named `name`: the tab
   * moves to the app's own window, as Chrome's does.
   */
  Schema.TaggedStruct("installApp", {
    ...OnTab,
    name: Text(MAX_APP_NAME).check(Schema.isMinLength(1)),
  }),
  /** Moves the tab, on an installed app's page, to a window of that app of its own. */
  Schema.TaggedStruct("openInApp", OnTab),
  /** Moves the tab of an app's window to the browser's window the person used last. */
  Schema.TaggedStruct("openInBrowser", OnTab),
  /**
   * Opens the tab's page in the other browser its state names, where its
   * protected video can play (decision 0177); the tab stays.
   */
  Schema.TaggedStruct("openElsewhere", OnTab),
  /** Opens the app at its start, in a window of its own. */
  Schema.TaggedStruct("launchApp", { app: BrowserAppId }),
  /** Uninstalls the app: its windows close, and the system's shortcut to it goes. */
  Schema.TaggedStruct("uninstallApp", { app: BrowserAppId }),
  // The extensions' (decision 0129).
  /** Turns the extension on or off, for every shared tab. */
  Schema.TaggedStruct("setExtension", { extension: BrowserExtensionId, on: Schema.Boolean }),
  /** Shows the extension's button in the toolbar, or only in the extensions menu. */
  Schema.TaggedStruct("pinExtension", { extension: BrowserExtensionId, pinned: Schema.Boolean }),
  /** Asks the person for a folder, over the window it is asked from, and loads the extension in it. */
  Schema.TaggedStruct("loadUnpacked", {}),
  /** Reads an unpacked extension's folder again. */
  Schema.TaggedStruct("reloadExtension", { extension: BrowserExtensionId }),
  /** Removes an extension the person added or loaded, and what it kept. */
  Schema.TaggedStruct("removeExtension", { extension: BrowserExtensionId }),
  /** Clears one of the extension's errors (`ExtensionError`), or, with `null`, all of them. */
  Schema.TaggedStruct("clearExtensionErrors", {
    extension: BrowserExtensionId,
    error: Schema.NullOr(Schema.Int),
  }),
  /**
   * Fetches an extension from the Chrome Web Store, by its page's link or
   * its id, and asks the person about it (`ExtensionReview`).
   */
  Schema.TaggedStruct("addExtension", { from: Text(2048) }),
  /** The person's answer about the extension under review: add it, or not. */
  Schema.TaggedStruct("answerReview", { extension: BrowserExtensionId, add: Schema.Boolean }),
  /** Installs the newer version of an extension from the store that asks for more. */
  Schema.TaggedStruct("updateExtension", { extension: BrowserExtensionId }),
  /** Opens the extension's options in a new tab, in front of the person. */
  Schema.TaggedStruct("extensionOptions", { extension: BrowserExtensionId }),
  /**
   * Gives the extension's command `command` the shortcut `shortcut`, as
   * Chrome writes it (`shortcutText`), or takes its shortcut away (`null`).
   * Another command that had it loses it (decision 0179).
   */
  Schema.TaggedStruct("setExtensionShortcut", {
    extension: BrowserExtensionId,
    command: Text(256),
    shortcut: Schema.NullOr(Text(64)),
  }),
  /** Has the extension's command work while the browser is not in front too, or only in it. */
  Schema.TaggedStruct("setExtensionShortcutScope", {
    extension: BrowserExtensionId,
    command: Text(256),
    global: Schema.Boolean,
  }),
  /**
   * The person is typing a shortcut on the page of the extensions'
   * shortcuts: none of them works meanwhile, so the keys reach the page.
   */
  Schema.TaggedStruct("typingExtensionShortcut", { typing: Schema.Boolean }),
  /**
   * Sets where the extension may read and change sites (decision 0180): it
   * loads again, its id kept, so the change takes.
   */
  Schema.TaggedStruct("setExtensionSiteAccess", {
    extension: BrowserExtensionId,
    access: BrowserExtensionSiteAccess,
  }),
  /** Lets the extension on `site` too, as the extensions menu's "On <site>" does. */
  Schema.TaggedStruct("allowExtensionOnSite", {
    extension: BrowserExtensionId,
    site: BrowserExtensionSite,
  }),
  /** The sites the person allows no extension on: every extension loads again with them. */
  Schema.TaggedStruct("setBlockedSites", {
    sites: Schema.Array(BrowserExtensionSite).check(
      Schema.isMaxLength(MAX_BROWSER_EXTENSION_SITES),
    ),
  }),
  /** Shows `extension`'s side panel beside the window's tab in front, or closes the panel (`null`). */
  Schema.TaggedStruct("sidePanel", { extension: Schema.NullOr(BrowserExtensionId) }),
  /**
   * Opens the extension's popup, its page `popup` (`ExtensionButton`),
   * under `anchor` in the window it is asked from; or closes it, when it is
   * open there.
   */
  Schema.TaggedStruct("extensionPopup", {
    extension: BrowserExtensionId,
    popup: Text(2048),
    anchor: Box,
  }),
]);
export type DesktopBrowserCommand = typeof DesktopBrowserCommand.Type;

const Bounds = Box;

/**
 * Where the browser window's page wants the front tab drawn, in the page's
 * CSS pixels, or `null` when it shows none. `covered`: something of the page
 * lies over that area (a menu, the suggestions), so the tab is drawn as a
 * still picture until it is not. `tab`: the tab the page lays out there,
 * which the window waits for before it shows. `devTools`: where the page
 * wants that tab's docked developer tools, beside `bounds`; `null` when it
 * lays out none.
 */
export const BrowserPlacement = Schema.Struct({
  bounds: Schema.NullOr(Bounds),
  devTools: Schema.NullOr(Bounds),
  covered: Schema.Boolean,
  tab: Schema.NullOr(BrowserTabRef),
});
export type BrowserPlacement = typeof BrowserPlacement.Type;

/**
 * The bubbles a browser's window draws over its tab, each in a view of its
 * own laid over the page, as Chrome's are: finding in the page, the zoom, what
 * the site asks, the line about leaving full screen, the offer of another
 * browser for protected video, and the pop-ups blocked. The page under them
 * stays live.
 */
export const BROWSER_BUBBLES = [
  "find",
  "zoom",
  "site",
  "fullScreen",
  "otherBrowser",
  "popups",
] as const;
export const BrowserBubble = Schema.Literals(BROWSER_BUBBLES);
export type BrowserBubble = typeof BrowserBubble.Type;

/** The name a bubble's window takes as the window's page opens it (`window.open`). */
export const bubbleFrameName = (bubble: BrowserBubble) => `j3-bubble-${bubble}`;

/**
 * Where the browser window's page wants a bubble's view, in the page's CSS
 * pixels, or `null` to hide it. `focus`: the view takes the keys, as the
 * find box does as it opens.
 */
export const BrowserBubblePlacement = Schema.Struct({
  bubble: BrowserBubble,
  bounds: Schema.NullOr(Bounds),
  focus: Schema.Boolean,
});
export type BrowserBubblePlacement = typeof BrowserBubblePlacement.Type;

/**
 * From the main process: a drag it carries is over this window's strip, the
 * pointer at `x` in its page's CSS pixels. `tab` is the tab the pointer
 * holds, `grab` px from its start, or from its group's chip when `group` is
 * dragged whole; `tabs` is every tab dragged, in order. Once they are in this
 * window, the strip draws them under the pointer, the others making room; a
 * private tab and a shared one never come to the same strip. `drop`: they
 * were let go there, and the page puts them where it draws them (`move`, or
 * `moveGroup`). `null`: the drag left the strip, or ended.
 */
export const BrowserTabDragOver = Schema.NullOr(
  Schema.Struct({
    tab: BrowserTabRef,
    tabs: Schema.Array(BrowserTabRef).check(Schema.isMinLength(1)),
    group: Schema.NullOr(TabGroupId),
    x: Pixels,
    grab: Pixels,
    drop: Schema.Boolean,
  }),
);
export type BrowserTabDragOver = typeof BrowserTabDragOver.Type;

/**
 * How far above or below a window's tab strip, in CSS pixels, the pointer
 * still counts as over it: a tab dragged that little off the strip stays in
 * it, and one let go that near another strip goes in, as in Chrome.
 */
export const TAB_STRIP_MAGNETISM = 15;

/**
 * What a process of the browser is, as its task manager names it: the
 * browser's own, the GPU's, one of the app's own pages, one of tabs, one of
 * an extension, one of Chromium's services (`utility`), or another.
 */
export const BrowserTaskKind = Schema.Literals([
  "browser",
  "gpu",
  "app",
  "tab",
  "extension",
  "utility",
  "other",
]);
export type BrowserTaskKind = typeof BrowserTaskKind.Type;

/**
 * A process of the browser, as its task manager lists it. `names`: what runs
 * in it, its tabs' titles, its extensions' names or a service's name.
 * `memory`: what it holds in memory now, in kilobytes (its working set).
 * `cpu`: its share of one core since the task manager last read it, in
 * percent. `endable`: the person may end it, a process of tabs alone.
 */
export const BrowserTask = Schema.Struct({
  pid: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  kind: BrowserTaskKind,
  names: Schema.Array(Text(1024)).check(Schema.isMaxLength(256)),
  memory: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  cpu: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
  endable: Schema.Boolean,
});
export type BrowserTask = typeof BrowserTask.Type;

/** Every process of the browser, as its task manager lists them. */
export const BrowserTasks = Schema.Array(BrowserTask).check(Schema.isMaxLength(1024));
export type BrowserTasks = typeof BrowserTasks.Type;

const StillImage = Schema.String.check(
  Schema.isStartingWith("data:image/"),
  Schema.isMaxLength(20_000_000),
);

/**
 * A still picture of a tab, for the page to draw while it covers the tab,
 * and of its docked developer tools (`devTools`) while they are open.
 */
export const BrowserStill = Schema.Struct({
  tab: BrowserTabRef,
  image: StillImage,
  devTools: Schema.optionalKey(StillImage),
});
export type BrowserStill = typeof BrowserStill.Type;

/**
 * A row of a menu of a `BrowserContextMenu` that is not a submenu. A note
 * does nothing, as "No spelling suggestions". An item with `checked` is one
 * that is on or off, as a video's Loop, and shows which. `swatch`: the color
 * of the tab group the item is, shown before its label as Chrome's tab menu
 * shows a group's.
 */
const BrowserMenuLeaf = Schema.Union([
  Schema.TaggedStruct("item", {
    label: Text(512),
    enabled: Schema.Boolean,
    checked: Schema.optionalKey(Schema.Boolean),
    swatch: Schema.optionalKey(TabGroupColor),
  }),
  Schema.TaggedStruct("note", { label: Text(512) }),
  Schema.TaggedStruct("separator", {}),
]);

/** How many rows a submenu of a `BrowserContextMenu` holds. */
export const MAX_SUBMENU_ROWS = 32;

/** A row of a `BrowserContextMenu`: a leaf, or a submenu of leaves beside it, as Chrome's Spell check. */
export const BrowserMenuRow = Schema.Union([
  ...BrowserMenuLeaf.members,
  Schema.TaggedStruct("submenu", {
    label: Text(512),
    rows: Schema.Array(BrowserMenuLeaf).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(MAX_SUBMENU_ROWS),
    ),
  }),
]);
export type BrowserMenuRow = typeof BrowserMenuRow.Type;

/** How many rows a `BrowserContextMenu` holds in all, a submenu's counted. */
export const MAX_MENU_ROWS = 64;

/**
 * A menu's rows in the order they are counted, each submenu's own after it:
 * a row's place there is what `contextMenu` answers with.
 */
export const menuRowsInOrder = (
  rows: ReadonlyArray<BrowserMenuRow>,
): ReadonlyArray<BrowserMenuRow> =>
  rows.flatMap((row) => (row._tag === "submenu" ? [row, ...row.rows] : [row]));

/**
 * From the main process: a menu for the window's page to draw, in the app's
 * own look, over the tab: the menu of the page in `tab`, for the person's
 * right-click or their menu key, or the tab's own. It opens `at`, in the
 * page's CSS pixels, and the page answers with a `contextMenu` command. A
 * newer one takes its place. `fills`: the tab's page fills the window, in
 * full screen, so the menu comes over the page's still across the window.
 */
export const BrowserContextMenu = Schema.Struct({
  id: MenuId,
  tab: BrowserTabRef,
  at: Point,
  fills: Schema.Boolean,
  rows: Schema.Array(BrowserMenuRow).check(
    Schema.isMinLength(1),
    Schema.makeFilter(
      (rows: ReadonlyArray<BrowserMenuRow>) =>
        menuRowsInOrder(rows).length <= MAX_MENU_ROWS || "at most 64 rows, a submenu's counted",
    ),
  ),
});
export type BrowserContextMenu = typeof BrowserContextMenu.Type;

/**
 * From the main process, for the person's saved addresses, cards and
 * logins (decisions 0144, 0146 and 0114):
 *
 * - `asked`: the person is in a field of `tab`'s page that an address fills,
 *   a card or a login does, as `kind` says. The page answers with the ones
 *   to list (`showAutofill`), or not at all when there are none. A page
 *   before cards reads a card's ask as nothing, and one before logins a
 *   login's.
 * - `picked`: the person picked the row `row` of the list for `ask`. The
 *   page has the server fill it into the tab.
 */
export const BrowserAutofill = Schema.Union([
  Schema.TaggedStruct("asked", {
    ask: AutofillAsk,
    tab: BrowserTabRef,
    kind: AutofillKind,
  }),
  Schema.TaggedStruct("picked", { ask: AutofillAsk, tab: BrowserTabRef, row: Index }),
]);
export type BrowserAutofill = typeof BrowserAutofill.Type;

/** A picture of the page the app took as the person asked, and where it went. */
export const BrowserScreenshotTaken = Schema.Struct({ tab: BrowserTabRef, to: ScreenshotTo });
export type BrowserScreenshotTaken = typeof BrowserScreenshotTaken.Type;

/** How finding in a page went: the match shown, of how many. */
export const BrowserFound = Schema.Struct({
  tab: BrowserTabRef,
  active: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  matches: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});
export type BrowserFound = typeof BrowserFound.Type;

/** The most entries a tab's history holds, as Chromium keeps (`kMaxSessionHistoryEntries`). */
const MAX_HISTORY_ENTRIES = 50;

/**
 * A tab's own history, for the lists its back and forward buttons open:
 * each page it went to, oldest first, with its title and its site's icon,
 * and the one it shows now (`active`). A new tab's blank page is an entry
 * with an empty address.
 */
export const BrowserTabHistory = Schema.Struct({
  tab: BrowserTabRef,
  entries: Schema.Array(
    Schema.Struct({ url: Address, title: Text(1024), icon: Schema.NullOr(BrowserTabIcon) }),
  ).check(Schema.isMaxLength(MAX_HISTORY_ENTRIES)),
  active: Index,
});
export type BrowserTabHistory = typeof BrowserTabHistory.Type;

/** The certificate the page a tab shows came with: whose it is, who issued it, and its dates, in milliseconds. */
export const BrowserCertificate = Schema.Struct({
  tab: BrowserTabRef,
  name: Text(256),
  issuer: Text(256),
  from: Schema.Finite,
  to: Schema.Finite,
});
export type BrowserCertificate = typeof BrowserCertificate.Type;

/**
 * A browser shortcut pressed while a tab's page had the keys: the page of
 * the tab's window handles it as if pressed there.
 */
export const BrowserShortcut = Schema.Literals(BROWSER_SHORTCUTS);
export type BrowserShortcut = typeof BrowserShortcut.Type;

/** A browser shortcut pressed while `tab`'s page had the keys, which it acts on. */
export const BrowserShortcutPressed = Schema.Struct({
  shortcut: BrowserShortcut,
  tab: BrowserTabRef,
});
export type BrowserShortcutPressed = typeof BrowserShortcutPressed.Type;

export {
  browserShortcutOf,
  shortcutIsReserved,
  shortcutTakesTheKeys,
  type PressedKey,
} from "./shortcuts.ts";

/**
 * Who went to a page: the person, or a bot. A bot is named as it was on the
 * tab then; `bot` is null for one the browser could not tell, as when no
 * window of the app had said who was on the tab.
 */
export const BrowserVisitor = Schema.Union([
  Schema.TaggedStruct("person", {}),
  Schema.TaggedStruct("bot", {
    bot: Schema.NullOr(Schema.Struct({ id: BotId, name: Profile.fields.name })),
  }),
]);
export type BrowserVisitor = typeof BrowserVisitor.Type;

/** How many of the bookmarks that hold what is typed a window sends with it. */
export const MAX_BOOKMARKS_SUGGESTED = 50;

/** Whether a bookmark's title or address holds every word of `text`, in any case. */
export const bookmarkHolds = (
  text: string,
  bookmark: { readonly url: string; readonly title: string },
): boolean => {
  const words = text
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word !== "");
  const held = `${bookmark.title} ${bookmark.url}`.toLowerCase();
  return words.length > 0 && words.every((word) => held.includes(word));
};

/**
 * What the address bar suggests for what is typed, the one Enter takes first.
 * `go`: the address typed; `typed`, where it is to be gone to as the person wrote it, with no
 * scheme, which says that either a secure connection or a plain one may do. `search`: searching for `text` with
 * `engine`, at `url`: what was typed, or what the engine suggests.
 */
export const BrowserSuggestion = Schema.Union([
  Schema.TaggedStruct("tab", {
    tab: BrowserTabRef,
    url: Address,
    title: Text(1024),
    icon: Schema.NullOr(BrowserTabIcon),
  }),
  Schema.TaggedStruct("visited", {
    url: Address,
    title: Text(1024),
    /** The site's icon, when a tab showed it since the app started. */
    icon: Schema.NullOr(BrowserTabIcon),
    /** The person, when they went there themselves; else the bot that went there last. */
    by: BrowserVisitor,
    at: Schema.Int,
  }),
  /** A page the person bookmarked, by the title they gave it. */
  Schema.TaggedStruct("bookmark", {
    url: Address,
    title: Text(1024),
    icon: Schema.NullOr(BrowserTabIcon),
  }),
  Schema.TaggedStruct("go", { url: Address, typed: Schema.optionalKey(Address) }),
  Schema.TaggedStruct("search", { text: Text(1024), engine: SearchEngineId, url: Address }),
]);
export type BrowserSuggestion = typeof BrowserSuggestion.Type;

/**
 * What is typed in the address bar. `complete`: whether a page visited may
 * stand for it as its completion; not after the person deleted some of it,
 * or typed short of its end, as in Chromium, so what is left is what they
 * meant. `on`: the tab it is typed on, which no "go to the tab" names.
 * `keyword`: the engine the person is searching with by its shortcut, after
 * Tab or a space; what is typed is then only the words to search for.
 * `bookmarks`: the person's bookmarks that hold what is typed, which the
 * window has from the server. `searches`: whether to wait for the searches
 * the engine suggests, when the person lets it be asked; the window asks
 * first without them, so what the computer knows shows at once.
 */
export const BrowserSuggestRequest = Schema.Struct({
  text: Text(1024),
  complete: Schema.Boolean,
  on: Schema.NullOr(BrowserTabRef),
  keyword: Schema.NullOr(SearchEngineId),
  bookmarks: Schema.Array(Schema.Struct({ url: Address, title: Text(1024) })).check(
    Schema.isMaxLength(MAX_BOOKMARKS_SUGGESTED),
  ),
  searches: Schema.Boolean,
});
export type BrowserSuggestRequest = typeof BrowserSuggestRequest.Type;

/** A visit of a shared tab to a page, with the page's title. */
export const BrowserVisit = Schema.Struct({
  url: Address,
  title: Text(1024),
  /** In milliseconds since the epoch. */
  at: Schema.Int,
  by: BrowserVisitor,
});
export type BrowserVisit = typeof BrowserVisit.Type;

/**
 * What the history page asks for: the visits whose title or address holds
 * the words of `text`, from before `before` when it reads on.
 */
export const BrowserHistoryRequest = Schema.Struct({
  text: Text(1024),
  before: Schema.optionalKey(Schema.Int),
});
export type BrowserHistoryRequest = typeof BrowserHistoryRequest.Type;

/** What the downloads page asks for: the downloads whose name or address holds the words of `text`. */
export const BrowserDownloadsRequest = Schema.Struct({ text: Text(1024) });
export type BrowserDownloadsRequest = typeof BrowserDownloadsRequest.Type;

/** Every download the browser keeps that the request found, the latest first. */
export const BrowserDownloadsPage = Schema.Struct({ downloads: Schema.Array(DesktopDownload) });
export type BrowserDownloadsPage = typeof BrowserDownloadsPage.Type;

/** The visits found, the latest first, and whether there are more before them. */
export const BrowserHistoryPage = Schema.Struct({
  visits: Schema.Array(BrowserVisit),
  more: Schema.Boolean,
});
export type BrowserHistoryPage = typeof BrowserHistoryPage.Type;
