// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import { MAX_ATTACHMENT_NAME_LENGTH, MAX_ATTACHMENT_SIZE } from "./attachment.ts";
import { DeviceId, NonNegativeInt, PositiveInt } from "./base.ts";
import {
  BrowserExtensionCard,
  BrowserExtensionId,
  BrowserExtensionSites,
  BrowserFormOffer,
  BrowserLoginOffer,
  BrowserPageInput,
  BrowserPointerAim,
  BrowserTabGroup,
  BrowserTabIcon,
  BrowserTabRef,
  BrowserViewArea,
  MAX_BROWSER_VIEW,
} from "./browser.ts";
import {
  BrowserAction,
  BrowserActOutcome,
  BrowserAddress,
  BrowserDialogOutcome,
  BrowserEvaluation,
  BrowserImage,
  BrowserFindText,
  BrowserLocator,
  BrowserNavigation,
  BrowserPageChanges,
  BrowserPageSnapshot,
  BrowserPageState,
  BrowserReadiness,
  BrowserTask,
  BrowserViewport,
  BrowserWaitCondition,
  MAX_BROWSER_EXPRESSION_LENGTH,
  MAX_BROWSER_TIMEOUT_MS,
  MAX_BROWSER_TYPE_LENGTH,
} from "./browserTools.ts";
import { AvatarChoice } from "./bot.ts";
import {
  FillField,
  FormValues,
  LoginFillFields,
  LoginPassword,
  LoginUsername,
  SiteOrigin,
} from "./secrets.ts";

// The page host protocol (decision 0110): what the J3 Bots server asks of a
// browser that runs tabs for it, and what that browser tells the server.
// Two hosts speak it: the desktop app's own browser, over the desktop's
// connection, and the server's own browser, in the server's process. The
// server is the caller; the host answers. A host never speaks raw CDP to
// the server: one call is one piece of page work, run beside the page.
//
// Tab refs are the server's (`BrowserTabRef`). A tab a host opens by itself,
// as a pop-up or the person's new tab, gets a ref the host mints, with at
// least 128 bits of randomness, and the server keeps it.

/** Bumped when a change would break a host and a server built a version apart. */
export const BROWSER_HOST_PROTOCOL_VERSION = 2;

// ---------------------------------------------------------------------------
// Sign-ins: cookies and site storage

/**
 * SameSite as Chromium keeps it. `unspecified` is a cookie set without the
 * attribute, which Chromium treats as `lax` with exceptions of its own; it
 * must stay `unspecified` when it moves between hosts.
 */
export const BrowserCookieSameSite = Schema.Literals([
  "unspecified",
  "no_restriction",
  "lax",
  "strict",
]);
export type BrowserCookieSameSite = typeof BrowserCookieSameSite.Type;

/** The site a partitioned (CHIPS) cookie belongs under. */
export const BrowserCookiePartition = Schema.Struct({
  topLevelSite: Schema.String,
  hasCrossSiteAncestor: Schema.Boolean,
});
export type BrowserCookiePartition = typeof BrowserCookiePartition.Type;

/**
 * One cookie, in the shape every host can read and write without loss.
 * `domain` never has a leading dot: `hostOnly` says whether the cookie is
 * sent to that host alone or to its subdomains too.
 */
export const BrowserCookie = Schema.Struct({
  name: Schema.String,
  value: Schema.String,
  domain: Schema.String.check(Schema.isMinLength(1)),
  hostOnly: Schema.Boolean,
  path: Schema.String.check(Schema.isStartingWith("/")),
  secure: Schema.Boolean,
  httpOnly: Schema.Boolean,
  sameSite: BrowserCookieSameSite,
  /**
   * When it expires, in Unix seconds. Absent for a session cookie, which
   * J3 Bots keeps until the site removes it: a host that restarts is no
   * reason to sign out.
   */
  expires: Schema.optionalKey(Schema.Finite),
  partition: Schema.optionalKey(BrowserCookiePartition),
});
export type BrowserCookie = typeof BrowserCookie.Type;

/** What names a cookie: setting one with the same key replaces it. */
export const BrowserCookieKey = Schema.Struct({
  name: Schema.String,
  domain: Schema.String.check(Schema.isMinLength(1)),
  hostOnly: Schema.Boolean,
  path: Schema.String,
  /**
   * The partition, whole, for a partitioned cookie: Chromium keeps one cookie
   * apart from another of the same name under the same top-level site when
   * their `hasCrossSiteAncestor` differs.
   */
  partition: Schema.optionalKey(BrowserCookiePartition),
});
export type BrowserCookieKey = typeof BrowserCookieKey.Type;

/** Cookies set and removed, in one batch. */
export const BrowserCookieChanges = Schema.Struct({
  set: Schema.Array(BrowserCookie),
  removed: Schema.Array(BrowserCookieKey),
});
export type BrowserCookieChanges = typeof BrowserCookieChanges.Type;

/**
 * One IndexedDB database, in the shape Playwright's `storageState` reads
 * and writes. A record's `keyEncoded` and `valueEncoded` are Playwright's
 * own encoding of values JSON cannot hold, such as dates and binary data,
 * passed through untouched.
 */
export const BrowserIndexedDb = Schema.Struct({
  name: Schema.String,
  version: Schema.Int,
  stores: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      autoIncrement: Schema.Boolean,
      keyPath: Schema.optionalKey(Schema.String),
      keyPathArray: Schema.optionalKey(Schema.Array(Schema.String)),
      records: Schema.Array(
        Schema.Struct({
          key: Schema.optionalKey(Schema.Json),
          keyEncoded: Schema.optionalKey(Schema.Json),
          value: Schema.optionalKey(Schema.Json),
          valueEncoded: Schema.optionalKey(Schema.Json),
        }),
      ),
      indexes: Schema.Array(
        Schema.Struct({
          name: Schema.String,
          keyPath: Schema.optionalKey(Schema.String),
          keyPathArray: Schema.optionalKey(Schema.Array(Schema.String)),
          multiEntry: Schema.Boolean,
          unique: Schema.Boolean,
        }),
      ),
    }),
  ),
});
export type BrowserIndexedDb = typeof BrowserIndexedDb.Type;

/**
 * What one origin keeps besides cookies. `indexedDb` is present only when
 * it was asked for: absent means not read, never empty.
 */
export const BrowserOriginStorage = Schema.Struct({
  /** `scheme://host[:port]`. */
  origin: Schema.String.check(Schema.isMinLength(1)),
  localStorage: Schema.Array(Schema.Struct({ name: Schema.String, value: Schema.String })),
  indexedDb: Schema.optionalKey(Schema.Array(BrowserIndexedDb)),
});
export type BrowserOriginStorage = typeof BrowserOriginStorage.Type;

/** What `storage.write` did: the origins it left as they were, to be written again. */
export const BrowserStorageWritten = Schema.Struct({
  waiting: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type BrowserStorageWritten = typeof BrowserStorageWritten.Type;

// ---------------------------------------------------------------------------
// Typing a saved login

/**
 * What a saved login's value goes into, by the field it fills:
 *
 * - `username`: an `<input>` of type text, email or tel;
 * - `password`: an `<input>` of type password;
 * - `totp`: an `<input>` of type text, tel, number or password.
 *
 * The field must have the focus in the page's top frame (through open shadow
 * roots), be shown, and take input. Anything else, a text area, an editable
 * element, a search box or a field in an embedded frame, is refused.
 */
export const BrowserFillField = FillField;
export type BrowserFillField = typeof BrowserFillField.Type;

/**
 * How `tab.fill` went.
 *
 * - `typed`: the value went into the focused field. `submitted` when Enter
 *   was pressed after it; `cleared` when a password the page kept after it
 *   was taken out of the field again.
 * - `refused`: nothing was typed. `field`: the focus is not on a field that
 *   takes this value in the top frame. `navigated`: the page is not at the
 *   address the server checked. `loading`: the page has not finished loading.
 */
export const BrowserFillResult = Schema.Union([
  Schema.TaggedStruct("typed", { submitted: Schema.Boolean, cleared: Schema.Boolean }),
  Schema.TaggedStruct("refused", {
    reason: Schema.Literals(["field", "navigated", "loading"]),
  }),
]);
export type BrowserFillResult = typeof BrowserFillResult.Type;

/**
 * How `tab.fillLogin` went.
 *
 * - `filled`: the values went into the page's sign-in fields: the user
 *   name's, the password's, or both.
 * - `refused`: nothing was put in. `field`: the page's top frame shows no
 *   sign-in field to take them. `navigated`: the page is not at the address
 *   the server checked. `loading`: the page has not finished loading.
 */
export const BrowserLoginFillResult = Schema.Union([
  Schema.TaggedStruct("filled", { fields: LoginFillFields }),
  Schema.TaggedStruct("refused", {
    reason: Schema.Literals(["field", "navigated", "loading"]),
  }),
]);
export type BrowserLoginFillResult = typeof BrowserLoginFillResult.Type;

/**
 * The site that asks the person for a user name and password over HTTP in a
 * tab, as `tab.signInAsked` gives it (decision 0162): its origin.
 */
export const BrowserSignInAsked = Schema.Struct({ origin: SiteOrigin });
export type BrowserSignInAsked = typeof BrowserSignInAsked.Type;

/** A login the person sent in a tab, as `logins.take` gives it: the page's origin and the values. */
export const BrowserLoginTaken = Schema.Struct({
  origin: SiteOrigin,
  username: LoginUsername,
  password: LoginPassword,
});
export type BrowserLoginTaken = typeof BrowserLoginTaken.Type;

/** The longest value `tab.fill` types: a login's password at most. */
export const MAX_BROWSER_FILL_LENGTH = 10_000;

// ---------------------------------------------------------------------------
// Filling a form with a saved address or card (decisions 0144 and 0146)

/** What a form is filled with: a saved address's values, or a card's. */
export const BrowserFormValues = FormValues;
export type BrowserFormValues = typeof BrowserFormValues.Type;

/**
 * How `tab.fillForm` and `tab.autofill` went.
 *
 * - `filled`: `fields` of the form took a value.
 * - `refused`: nothing was put in. `field`: the focus is not on a field
 *   that the values fill, or its form has none shown. `navigated`: the page
 *   is not at the address the server checked. `loading`: the page has not
 *   finished loading. `declined`: the person did not confirm this card for
 *   the field they asked from (`tab.autofill` alone).
 */
export const BrowserFormFillResult = Schema.Union([
  Schema.TaggedStruct("filled", { fields: PositiveInt }),
  Schema.TaggedStruct("refused", {
    reason: Schema.Literals(["field", "navigated", "loading", "declined"]),
  }),
]);
export type BrowserFormFillResult = typeof BrowserFormFillResult.Type;

/**
 * How `tab.confirmCard` went: the person let the card be filled into the
 * field they asked from, or not. `field`: that field's frame is gone or
 * shows another origin than when they clicked into it. `declined`: they
 * said no.
 */
export const BrowserCardConfirmResult = Schema.Union([
  Schema.TaggedStruct("confirmed", {}),
  Schema.TaggedStruct("refused", { reason: Schema.Literals(["field", "declined"]) }),
]);
export type BrowserCardConfirmResult = typeof BrowserCardConfirmResult.Type;

/** An address or a card the person sent in a tab, as `forms.take` gives it: the page's origin and the values. */
export const BrowserFormTaken = Schema.Struct({
  origin: SiteOrigin,
  values: BrowserFormValues,
});
export type BrowserFormTaken = typeof BrowserFormTaken.Type;

// ---------------------------------------------------------------------------
// The host

/**
 * What a host can do. A flag a host does not send is a thing it cannot do,
 * so a newer host's flags pass an older server by.
 *
 * - `screencast`, `input`: a viewer can watch and drive its tabs.
 * - `cookies`, `storage`, `indexedDb`: it reads and writes sign-ins;
 *   `indexedDb`, origins' databases too (`storage.read`, `storage.write`).
 * - `files`: it hands the server a file a bot's action downloaded
 *   (`download.finished`, `download.take`) and takes files for a bot's
 *   upload (`files.put`).
 * - `changeEvents`: it sends `cookies.changed` and `storage.changed` itself,
 *   as its sites change them. The server reads a host without it again
 *   after its pages load and while it has tabs open.
 * - `privateTabs`: the person can open a private tab on it.
 * - `nativeView`: the person sees its tabs in a view of its own, in the
 *   app, and uses them there (`person.input`, `tab.focused`).
 * - `pointers`: its pictures of a tab (`tab.screencast`) show the bots on
 *   the tab, as its pages draw their pointers themselves; never its
 *   screenshots and snapshots, which are a bot's.
 * - `automation`: its pages say they are under automation
 *   (`navigator.webdriver`) only while a bot is on their tab, as the server
 *   says (`tab.automation`, `automated` in `tab.open`). A host without it
 *   says what its browser always is: the server's is always automated.
 * - `icons`: it reports each tab's site icon (`icon` on `tab.opened` and
 *   `tab.changed`, and `icons` in its hello).
 * - `emulation`: it lays a tab's page out at a viewer's size (`tab.emulate`).
 * - `logins`: its app offers the person to save a login they send in a
 *   shared tab, and fills one they pick (decision 0114): `logins.read`,
 *   `logins.take` and `tab.fillLogin`.
 * - `forms`: it fills a form with a saved address (decision 0144): a bot's
 *   (`tab.fillForm`) and, for a host whose app has a person, the person's
 *   (`tab.autofill`), whose app also offers to save an address they send
 *   (`forms.read`, `forms.take`).
 * - `cards`: it fills a form with a saved card too, and offers to save one
 *   (decision 0146): what `forms` names, with a card's values, the
 *   person's fill once they confirm it on the computer (`tab.confirmCard`).
 * - `storeExtensions`: it runs extensions the person added from the Chrome
 *   Web Store, and tells which (`extensions.store`), so the server's
 *   browser runs them too (decision 0129).
 * - `extensionChanges`: it adds and removes extensions from the store as the
 *   person said yes to on a bot's card (`extensions.change`).
 * - `extensionSites`: it says which extensions it runs and, for one with a
 *   switch of its own for a site, whether it is on there
 *   (`extensions.read`), and turns that switch (`extensions.site`).
 * - `siteSignIns`: its app asks the person when a site asks for a user name and
 *   password over HTTP, and answers with a login of theirs that the server
 *   sends (decision 0162): `tab.signInAsked` and `tab.answerSignIn`.
 * - `snapshotBoxes`: its snapshot's tree carries boxes only when `boxes`
 *   asks for them, with what a frame holds in the viewport's coordinates,
 *   and it says the viewport and its picture's scale. A host without it
 *   gives boxes always, what a frame holds in the frame's own.
 * - `readers`: it keeps what each reader of a page last read (`reader`), so it
 *   says what changed since (`tab.changes`), and it gives a part of a tree
 *   (`within`, `find`, `from`). A host without it gives only whole trees.
 * - `fullActions`: it clicks with keys held, drags from and to points, scrolls
 *   over a point, and waits for something to go (`gone`). A host without it
 *   leaves out what it does not know, so it is not asked.
 * - `fileRequests`: it says that a bot's action made the page ask for files
 *   (`filesAsked`), and gives it a bot's (`upload` without a locator).
 * - `groups`: it says the group each tab is in on its strip, in its hello
 *   and on `tab.changed` as it changes (decision 0182), for the phone's list
 *   of tabs. A host without it reports none.
 */
export const BrowserHostCapabilities = Schema.Struct({
  screencast: Schema.optionalKey(Schema.Literal(true)),
  input: Schema.optionalKey(Schema.Literal(true)),
  cookies: Schema.optionalKey(Schema.Literal(true)),
  storage: Schema.optionalKey(Schema.Literal(true)),
  indexedDb: Schema.optionalKey(Schema.Literal(true)),
  files: Schema.optionalKey(Schema.Literal(true)),
  changeEvents: Schema.optionalKey(Schema.Literal(true)),
  privateTabs: Schema.optionalKey(Schema.Literal(true)),
  nativeView: Schema.optionalKey(Schema.Literal(true)),
  pointers: Schema.optionalKey(Schema.Literal(true)),
  automation: Schema.optionalKey(Schema.Literal(true)),
  icons: Schema.optionalKey(Schema.Literal(true)),
  emulation: Schema.optionalKey(Schema.Literal(true)),
  logins: Schema.optionalKey(Schema.Literal(true)),
  forms: Schema.optionalKey(Schema.Literal(true)),
  cards: Schema.optionalKey(Schema.Literal(true)),
  storeExtensions: Schema.optionalKey(Schema.Literal(true)),
  extensionChanges: Schema.optionalKey(Schema.Literal(true)),
  extensionSites: Schema.optionalKey(Schema.Literal(true)),
  snapshotBoxes: Schema.optionalKey(Schema.Literal(true)),
  siteSignIns: Schema.optionalKey(Schema.Literal(true)),
  groups: Schema.optionalKey(Schema.Literal(true)),
  readers: Schema.optionalKey(Schema.Literal(true)),
  fullActions: Schema.optionalKey(Schema.Literal(true)),
  fileRequests: Schema.optionalKey(Schema.Literal(true)),
});
export type BrowserHostCapabilities = typeof BrowserHostCapabilities.Type;

/** Who reads a page, for its host to know what they last read of it: a bot's session, by its id. */
const BrowserReader = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200));

/** What the server learns of a host before it sends it any tab. */
export const BrowserHostHello = Schema.Struct({
  protocol: PositiveInt,
  /** `desktop` for the app's own browser, with its device; `server` for the server's. */
  host: Schema.Union([
    Schema.Struct({ kind: Schema.Literal("desktop"), device: DeviceId }),
    Schema.Struct({ kind: Schema.Literal("server") }),
  ]),
  platform: Schema.Struct({
    os: Schema.Literals(["linux", "darwin", "win32"]),
    arch: Schema.Literals(["x64", "arm64"]),
  }),
  /**
   * The browser as sites see it: what it truly is, as its own user agent
   * names it (decision 0112).
   */
  browser: Schema.Struct({
    /** Chromium's full version, such as `158.0.8127.88`. */
    version: Schema.String,
    userAgent: Schema.String,
  }),
  capabilities: BrowserHostCapabilities,
  /**
   * Names the store the host keeps its shared sign-ins in: a random id the
   * host mints when the store is created empty, keeps beside it, and mints
   * again whenever the store is emptied. The server takes a cookie missing
   * from a host as one the host removed only against what it last knew of
   * this same store; a host without one is always taken as new, and nothing
   * it lacks is removed from the others.
   */
  cookieStore: Schema.optionalKey(
    Schema.String.check(Schema.isMinLength(16), Schema.isMaxLength(200)),
  ),
  /**
   * Names this run of the host's browser: a random id the host mints each
   * time its browser starts. A session cookie the store held and the host
   * lacks is taken as lost to a restart only when the run is another than
   * the one the server last agreed with, or is not named; under the same
   * run, a missing cookie is one the site removed.
   */
  browserRun: Schema.optionalKey(
    Schema.String.check(Schema.isMinLength(16), Schema.isMaxLength(200)),
  ),
  /**
   * The tabs the host holds now: after a reconnect, the server matches them
   * with its registry. A private tab is not among them.
   */
  tabs: Schema.Array(BrowserPageState),
  /**
   * The private tabs the host holds now, apart from `tabs`, so the server
   * keeps showing them to the person after a reconnect or its own restart.
   * No bot lists or reads them. Left out, the host reports none: a
   * desktop never reports a private tab the person opened.
   */
  privateTabs: Schema.optionalKey(Schema.Array(BrowserPageState)),
  /** The icons of the tabs it holds that have one, from a host with `icons`. */
  icons: Schema.optionalKey(
    Schema.Array(Schema.Struct({ tab: BrowserTabRef, icon: BrowserTabIcon })),
  ),
  /** The groups of the tabs it holds that are in one, from a host with `groups`. */
  groups: Schema.optionalKey(
    Schema.Array(Schema.Struct({ tab: BrowserTabRef, group: BrowserTabGroup })),
  ),
  /**
   * False while a tab that opens on it now would send no picture: a desktop
   * with none of its windows on the person's screen, where no window can be
   * out of their sight (Wayland). The server opens a bot's new tab elsewhere
   * meanwhile. Left out, its new tabs paint.
   */
  paints: Schema.optionalKey(Schema.Boolean),
  /**
   * The refs among `tabs` the host opened again as it started, from the
   * shared tabs it held when it last ran as this device: a desktop app that
   * restarted. The server takes back a ref it knows, parked or waiting, and one
   * with no address, which it forgets by itself while the host is away, and
   * closes any other it no longer knows, which was closed meanwhile, rather
   * than take it as the person's new tab. Left out, none was.
   */
  restored: Schema.optionalKey(Schema.Array(BrowserTabRef)),
});
export type BrowserHostHello = typeof BrowserHostHello.Type;

/**
 * An extension the person added from the Chrome Web Store on a desktop, and
 * runs there (decision 0129): its version there, and what the person agreed
 * it may use, the APIs (`permissions`, by their manifest names) and the
 * sites (`hosts`, as match patterns) that version asks for. The server's
 * browser runs a version of it only within that.
 */
export const BrowserStoreExtension = Schema.Struct({
  id: BrowserExtensionId,
  version: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64)),
  permissions: Schema.Array(Schema.String.check(Schema.isMaxLength(128))).check(
    Schema.isMaxLength(200),
  ),
  hosts: Schema.Array(Schema.String.check(Schema.isMaxLength(1024))).check(Schema.isMaxLength(200)),
});
export type BrowserStoreExtension = typeof BrowserStoreExtension.Type;

/**
 * An extension from the Chrome Web Store a desktop has, as it tells the
 * server: what the person agreed it may use, whether it runs there, on and
 * not withdrawn by Google, and the sites the person lets it reach there.
 * The server's browser runs only those that run, on no site beyond what
 * every desktop that runs it lets it reach; one that does not run is still
 * one a bot may ask to remove. A desktop before site access tells no
 * `sites`: every site its manifest asks for.
 */
export const BrowserHeldExtension = Schema.Struct({
  ...BrowserStoreExtension.fields,
  runs: Schema.Boolean,
  sites: BrowserExtensionSites.pipe(
    Schema.withDecodingDefaultKey(
      Effect.succeed<BrowserExtensionSites>({ access: { _tag: "all" }, blocked: [] }),
    ),
  ),
});
export type BrowserHeldExtension = typeof BrowserHeldExtension.Type;

/** The most extensions from the store a host tells of. */
export const MAX_BROWSER_STORE_EXTENSIONS = 200;

/** A site as an extension's switch for one names it: the host of its address, as `URL` gives it. */
export const BrowserSiteHost = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(255),
  Schema.isPattern(/^[a-z0-9.\-[\]:]+$/),
);
export type BrowserSiteHost = typeof BrowserSiteHost.Type;

/**
 * An extension a host runs now (decision 0129): one that came with J3
 * (`bundled`), one the person added from the Chrome Web Store (`store`), or
 * one loaded from a folder on its computer (`unpacked`). `site` is, for an
 * extension with a switch of its own for one site (uBlock Origin Lite's
 * filtering mode), whether it is on for the site asked about; null for one
 * with none, which runs on every site it can reach, and when no site was
 * asked about.
 */
export const BrowserHostExtension = Schema.Struct({
  id: BrowserExtensionId,
  name: Schema.String.check(Schema.isMaxLength(256)),
  version: Schema.String.check(Schema.isMaxLength(64)),
  source: Schema.Literals(["bundled", "store", "unpacked"]),
  site: Schema.NullOr(Schema.Boolean),
});
export type BrowserHostExtension = typeof BrowserHostExtension.Type;

/**
 * What the person said yes to on bots' cards, for a desktop to do: the
 * extensions from the store to add, each within what the card showed it
 * may use, and those to remove.
 */
export const BrowserExtensionChanges = Schema.Struct({
  add: Schema.Array(BrowserStoreExtension).check(Schema.isMaxLength(MAX_BROWSER_STORE_EXTENSIONS)),
  remove: Schema.Array(BrowserExtensionId).check(Schema.isMaxLength(MAX_BROWSER_STORE_EXTENSIONS)),
});
export type BrowserExtensionChanges = typeof BrowserExtensionChanges.Type;

/**
 * Why a host refused or could not finish a call. `detail` is the host's
 * own short account, for the bot to read; it never holds a value from a
 * password field.
 *
 * - `no-tab`: the host has no such tab.
 * - `stale-ref`: the ref's element is gone, or the page it was on is.
 * - `invalid-target`: the locator matches nothing it can act on, or more
 *   than one element.
 * - `not-editable`: the target does not take text, or is not a `<select>`.
 * - `timeout`: the step did not finish in time. It may have happened.
 * - `too-large`: the result is over the limit.
 * - `page`: the page or its script failed, as `detail` says.
 * - `refused`: the host will not do it: an address of another scheme, or a
 *   file it may not read.
 * - `unsupported`: the host cannot do this (see its capabilities).
 * - `closed`: the tab or the host closed during the call.
 */
export class BrowserHostError extends Schema.TaggedError<BrowserHostError>()("BrowserHostError", {
  reason: Schema.Literals([
    "no-tab",
    "stale-ref",
    "invalid-target",
    "not-editable",
    "timeout",
    "too-large",
    "page",
    "refused",
    "unsupported",
    "closed",
  ]),
  detail: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(2_000))),
}) {
  override get message(): string {
    const lead = BROWSER_HOST_ERROR_TEXT[this.reason];
    return this.detail === undefined ? lead : `${lead} ${this.detail}`;
  }
}

const BROWSER_HOST_ERROR_TEXT: Record<BrowserHostError["reason"], string> = {
  "no-tab": "That tab is not open.",
  "stale-ref":
    "The element of that ref is gone, or the page it was on. Take a new snapshot and use its refs.",
  "invalid-target": "Nothing on the page matches that target.",
  "not-editable": "That element does not take this input.",
  timeout:
    "The step did not finish in time; it may have happened. Look at the page before trying again.",
  "too-large": "The result is too large.",
  page: "The page failed.",
  refused: "The browser will not do that.",
  unsupported: "This browser cannot do that.",
  closed: "The tab closed.",
};

/** A download a host keeps for the server, by an id the host mints. */
export const BrowserDownloadId = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(64),
).pipe(Schema.brand("BrowserDownloadId"));
export type BrowserDownloadId = typeof BrowserDownloadId.Type;

/** A file's name, as a host saves it: no folder in it. */
export const BrowserFileName = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(MAX_ATTACHMENT_NAME_LENGTH),
  Schema.makeFilter(
    (name: string) =>
      (!/[\\/\u0000]/.test(name) && name !== "." && name !== "..") || "a name without a folder",
  ),
);

/** A file's bytes as they cross the connection: at most an attachment's size. */
const FileBytes = Schema.Uint8ArrayFromBase64.check(
  Schema.makeFilter(
    (bytes: Uint8Array) => bytes.length <= MAX_ATTACHMENT_SIZE || "at most an attachment's size",
  ),
);

/** How many bytes of a download one message carries, well under a socket message's limit. */
export const BROWSER_DOWNLOAD_CHUNK_BYTES = 1024 * 1024;

/** A piece of a download's bytes, as it crosses the connection. */
const FileChunk = Schema.Uint8ArrayFromBase64.check(
  Schema.makeFilter(
    (bytes: Uint8Array) =>
      (bytes.length > 0 && bytes.length <= BROWSER_DOWNLOAD_CHUNK_BYTES) || "one chunk",
  ),
);

/**
 * What a host tells the server without being asked, in order.
 *
 * - `tab.opened`: a tab the host opened by itself: a pop-up a page opened
 *   (`opener`), a new tab the person opened in the app, or one it opened
 *   again as it started (`restored`).
 * - `tab.changed`: a tab's page, title, loading, dialog or icon changed.
 *   `icon`, on it and on `tab.opened`, from a host with `icons`: the site's
 *   icon whenever it changes, null once the page has none. Left out, it is
 *   as it was.
 * - `tab.closed`: a tab closed: by the person, by its page, or because it
 *   crashed (`crashed`).
 * - `tab.focused`: the tab the person has in front of them in this host's
 *   app, or null when none is, as when none of its windows is on their
 *   screen. `paints` as in the hello, from a host that tells it, sent again
 *   whenever it changes.
 * - `person.input`: the person used a tab's page in this host's own view.
 *   Moving the pointer, scrolling the view, finding in the page and zooming
 *   are not sent.
 * - `pointer`: where an action points while it runs, for the acting bot's
 *   cursor, and what it is to do on the element there (`aim`), from a host
 *   since 0.27.
 * - `cookies.changed`: cookies the host's pages or sites changed. Never the
 *   host's own writes from `cookies.write`, and never a private tab's.
 * - `storage.changed`: origins whose storage may have changed, to read.
 * - `download.started`: a download began on the tab. The server decides
 *   then whose it is, so a bot that acts on the tab later never takes it.
 *   A desktop reports only one that began while a bot's action ran there:
 *   what the person downloads stays with them and is not reported at all.
 * - `download.finished`: a download the host reported started has ended,
 *   under the same id, as `outcome` says. A host sends it for every
 *   download it reported started. One `done` (or with no `outcome`, from a
 *   host before it) the host keeps until the server takes it
 *   (`download.take`) or the host restarts; one `cancelled` or `failed` left
 *   no file, and `size` is what had arrived.
 */
export const BrowserHostEvent = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("tab.opened"),
    page: BrowserPageState,
    opener: Schema.NullOr(BrowserTabRef),
    private: Schema.Boolean,
    icon: Schema.optionalKey(Schema.NullOr(BrowserTabIcon)),
    /** Opened again as the host started, under its old ref, as in the hello's `restored`. */
    restored: Schema.optionalKey(Schema.Literal(true)),
  }),
  Schema.Struct({
    type: Schema.Literal("tab.changed"),
    page: BrowserPageState,
    icon: Schema.optionalKey(Schema.NullOr(BrowserTabIcon)),
    /** The group the tab is in now, from a host with `groups`; left out, it is where it was. */
    group: Schema.optionalKey(Schema.NullOr(BrowserTabGroup)),
    /**
     * Which document the page shows, by how many it has had (`BrowserActOutcome.document`): what
     * was typed on one before is gone, whatever the address. Only the server's own host says it,
     * since only its tabs are let go once unused.
     */
    document: Schema.optionalKey(NonNegativeInt),
  }),
  Schema.Struct({
    type: Schema.Literal("tab.closed"),
    tab: BrowserTabRef,
    crashed: Schema.Boolean,
  }),
  Schema.Struct({
    type: Schema.Literal("tab.focused"),
    tab: Schema.NullOr(BrowserTabRef),
    paints: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.Struct({ type: Schema.Literal("person.input"), tab: BrowserTabRef }),
  Schema.Struct({
    type: Schema.Literal("pointer"),
    tab: BrowserTabRef,
    action: Schema.Literals(["move", "click"]),
    x: Schema.Finite,
    y: Schema.Finite,
    aim: Schema.optionalKey(BrowserPointerAim),
  }),
  Schema.Struct({ type: Schema.Literal("cookies.changed"), changes: BrowserCookieChanges }),
  Schema.Struct({
    type: Schema.Literal("storage.changed"),
    origins: Schema.Array(Schema.String),
  }),
  Schema.Struct({
    type: Schema.Literal("download.started"),
    tab: BrowserTabRef,
    download: BrowserDownloadId,
  }),
  Schema.Struct({
    type: Schema.Literal("download.finished"),
    tab: BrowserTabRef,
    download: BrowserDownloadId,
    /** The name the site gave it. */
    name: BrowserFileName,
    size: NonNegativeInt,
    /** How it ended. Left out, it is `done`. */
    outcome: Schema.optionalKey(Schema.Literals(["done", "cancelled", "failed"])),
  }),
]);
export type BrowserHostEvent = typeof BrowserHostEvent.Type;

/**
 * One picture of a tab while it is watched. The host sends the next only
 * after `tab.screencastAck` for this one, and keeps only the newest picture
 * waiting meanwhile.
 */
export const BrowserScreencastFrame = Schema.Struct({
  frame: NonNegativeInt,
  jpeg: Schema.Uint8ArrayFromBase64,
  /** The page's size in CSS pixels: the space input coordinates are in. */
  viewport: BrowserViewport,
});
export type BrowserScreencastFrame = typeof BrowserScreencastFrame.Type;

const tab = { tab: BrowserTabRef };

/**
 * The group of tabs a bot asked its tab to go in: its task's name, and the
 * bot's color for a group made for it, when the bot has one this version
 * knows.
 *
 * Never widen the name or the color in place: an older desktop app would
 * refuse the whole `tab.open`. A new value needs a new optional field
 * (docs/architecture/clients.md, "Protocol compatibility").
 */
export const BrowserTabGroupAsked = Schema.Struct({
  name: BrowserTask,
  color: Schema.optionalKey(AvatarChoice.fields.color),
});
export type BrowserTabGroupAsked = typeof BrowserTabGroupAsked.Type;

const Timeout = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_BROWSER_TIMEOUT_MS }));

/**
 * The calls the server makes on a page host. Each fails only with a
 * `BrowserHostError`; a call that names a tab the host does not have fails
 * with `no-tab`.
 */
export const BrowserHostRpcs = RpcGroup.make(
  /** Who the host is. Asked first, and again after every reconnect. */
  Rpc.make("host.hello", { success: BrowserHostHello, error: BrowserHostError }),
  /** The host's events, from the call on, until the connection ends. */
  Rpc.make("host.events", { success: BrowserHostEvent, error: BrowserHostError, stream: true }),
  /**
   * Opens a tab under the server's ref, at `url` or blank. A private tab
   * keeps its own cookies and storage, apart from the shared sign-ins, and
   * forgets them when it closes. `automated`: a bot is on it, so a host with
   * `automation` has its first page say it is under automation; any other
   * host ignores it. `group`: a bot's tab goes in the group of tabs of that
   * name, made in its color when there is none, on a host whose browser
   * groups tabs; any other host ignores it.
   */
  Rpc.make("tab.open", {
    payload: {
      ...tab,
      url: Schema.optionalKey(BrowserAddress),
      background: Schema.Boolean,
      private: Schema.Boolean,
      automated: Schema.optionalKey(Schema.Boolean),
      group: Schema.optionalKey(BrowserTabGroupAsked),
      readiness: Schema.optionalKey(BrowserReadiness),
      timeoutMs: Schema.optionalKey(Timeout),
    },
    success: BrowserPageState,
    error: BrowserHostError,
  }),
  /** Closes a tab. A tab that is already gone closes without error. */
  Rpc.make("tab.close", { payload: tab, error: BrowserHostError }),
  Rpc.make("tab.navigate", {
    payload: {
      ...tab,
      to: BrowserNavigation,
      readiness: Schema.optionalKey(BrowserReadiness),
      timeoutMs: Schema.optionalKey(Timeout),
    },
    success: BrowserPageState,
    error: BrowserHostError,
  }),
  /**
   * Reads the page with its refs. A ref holds until the page's document
   * changes: a later snapshot of the same document keeps it.
   */
  Rpc.make("tab.snapshot", {
    payload: {
      ...tab,
      includeImage: Schema.Boolean,
      boxes: Schema.optionalKey(Schema.Boolean),
      reader: Schema.optionalKey(BrowserReader),
      within: Schema.optionalKey(BrowserLocator),
      find: Schema.optionalKey(BrowserFindText),
      from: Schema.optionalKey(BrowserLocator),
    },
    success: BrowserPageSnapshot,
    error: BrowserHostError,
  }),
  /**
   * The page once it is done with what was last done to it, with what of its
   * tree changed since `reader` last read it. Only on a host with `readers`.
   */
  Rpc.make("tab.changes", {
    payload: { ...tab, reader: BrowserReader },
    success: BrowserPageChanges,
    error: BrowserHostError,
  }),
  Rpc.make("tab.act", {
    payload: { ...tab, action: BrowserAction },
    success: BrowserActOutcome,
    error: BrowserHostError,
  }),
  Rpc.make("tab.evaluate", {
    payload: {
      ...tab,
      expression: Schema.String.check(Schema.isMaxLength(MAX_BROWSER_EXPRESSION_LENGTH)),
      awaitPromise: Schema.Boolean,
      timeoutMs: Schema.optionalKey(Timeout),
    },
    success: BrowserEvaluation,
    error: BrowserHostError,
  }),
  Rpc.make("tab.waitFor", {
    payload: { ...tab, condition: BrowserWaitCondition },
    error: BrowserHostError,
  }),
  /**
   * Answers the dialog the page waits on; `invalid-target` when none waits.
   * With `tellOpened`, the host answers with what came of it. A server before
   * it never asks and takes no answer, and a host before it gives none.
   */
  Rpc.make("tab.dialog", {
    payload: {
      ...tab,
      accept: Schema.Boolean,
      promptText: Schema.optionalKey(
        Schema.String.check(Schema.isMaxLength(MAX_BROWSER_TYPE_LENGTH)),
      ),
      tellOpened: Schema.optionalKey(Schema.Literal(true)),
    },
    success: Schema.Union([BrowserDialogOutcome, Schema.Void]),
    error: BrowserHostError,
  }),
  Rpc.make("tab.screenshot", {
    payload: {
      ...tab,
      format: Schema.Literals(["png", "jpeg"]),
      quality: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 }))),
    },
    success: BrowserImage,
    error: BrowserHostError,
  }),
  /**
   * Pictures of the tab while the call runs, at most `maxWidth` by
   * `maxHeight` device pixels. One screencast runs per tab: a second call
   * while one runs is refused, and the server shares the one among its
   * viewers. A hidden tab keeps painting while it is watched. `still`: only
   * for one picture, which wakes no tab: a sleeping one ends the call with none.
   */
  Rpc.make("tab.screencast", {
    payload: {
      ...tab,
      maxWidth: Schema.Int.check(
        Schema.isBetween({ minimum: 64, maximum: MAX_BROWSER_VIEW.width }),
      ),
      maxHeight: Schema.Int.check(
        Schema.isBetween({ minimum: 64, maximum: MAX_BROWSER_VIEW.height }),
      ),
      quality: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 })),
      still: Schema.optionalKey(Schema.Boolean),
    },
    success: BrowserScreencastFrame,
    error: BrowserHostError,
    stream: true,
  }),
  Rpc.make("tab.screencastAck", {
    payload: { ...tab, frame: NonNegativeInt },
    error: BrowserHostError,
  }),
  /**
   * Lays the page out as on a viewer's screen, at `view`'s size, scale and
   * touch, or as the host's own again with null. Only asked of a host with
   * `emulation`. A host whose own person uses the tab keeps its own size
   * meanwhile, and takes `view` up again once they stop.
   */
  Rpc.make("tab.emulate", {
    payload: { ...tab, view: Schema.NullOr(BrowserViewArea) },
    error: BrowserHostError,
  }),
  /** A person's input to the page, through a viewer. */
  Rpc.make("tab.input", {
    payload: { ...tab, input: BrowserPageInput },
    error: BrowserHostError,
  }),
  /**
   * Types a saved login's value into the field that has the focus, checked
   * beside the page right before it types: the page is at `url`, loaded, and
   * the focused element in its top frame fits `field`. With `submit`, Enter
   * follows; after a password it always does, and a password the page keeps
   * on screen afterwards is taken out of the field again. The value is never
   * logged, returned or kept. A host that shows the tab in a window of its
   * own holds the person's input there until the fill ends, so no key of
   * theirs lands in the field among the value's.
   */
  Rpc.make("tab.fill", {
    payload: {
      ...tab,
      field: BrowserFillField,
      value: Schema.Redacted(Schema.String).check(
        Schema.makeFilter(
          (value: Redacted.Redacted<string>) => {
            const length = Redacted.value(value).length;
            return length >= 1 && length <= MAX_BROWSER_FILL_LENGTH;
          },
          { expected: `a value of 1 to ${MAX_BROWSER_FILL_LENGTH} characters` },
        ),
      ),
      url: BrowserAddress,
      submit: Schema.Boolean,
    },
    success: BrowserFillResult,
    error: BrowserHostError,
  }),
  /**
   * Whether a bot is on the tab, for a host with `automation`: its pages,
   * their frames included, say they are under automation
   * (`navigator.webdriver`) while one is, and no longer once none is.
   * `helpWaits`: a browser help card waits on the tab, so no bot is on it,
   * but its page must stay as it is for the person; left out by a server
   * that does not say.
   */
  Rpc.make("tab.automation", {
    payload: {
      ...tab,
      automated: Schema.Boolean,
      helpWaits: Schema.optionalKey(Schema.Boolean),
    },
    error: BrowserHostError,
  }),
  /**
   * Fills a login for the person, who picked it in the app (decision 0114),
   * checked beside the page right before: the page is at `url` and loaded.
   * The first password field shown in its top frame takes `password`, and
   * the user name field before it `username`; a page that asks for the user
   * name alone has its only one take it. Each value goes in through the
   * document's own editing, as a browser's autofill does, and nothing is
   * sent. The values are never logged, returned or kept.
   */
  Rpc.make("tab.fillLogin", {
    payload: {
      ...tab,
      url: BrowserAddress,
      username: Schema.NullOr(LoginUsername),
      password: LoginPassword,
    },
    success: BrowserLoginFillResult,
    error: BrowserHostError,
  }),
  /**
   * The site whose sign-in over HTTP the tab shows the person now (decision
   * 0162), for a login of theirs they pick: none when nothing asks, or only
   * a proxy, or a site no login is kept for.
   */
  Rpc.make("tab.signInAsked", {
    payload: tab,
    success: Schema.NullOr(BrowserSignInAsked),
    error: BrowserHostError,
  }),
  /**
   * Answers the sign-in the tab shows with a login the person picked,
   * checked beside the site right before: the tab still asks for `origin`.
   * Whether it did, and was answered. The values are never logged, returned
   * or kept.
   */
  Rpc.make("tab.answerSignIn", {
    payload: {
      ...tab,
      origin: SiteOrigin,
      username: Schema.NullOr(LoginUsername),
      password: LoginPassword,
    },
    success: Schema.Boolean,
    error: BrowserHostError,
  }),
  /**
   * The login the person sent in the tab and chose to save, which the host
   * offered as `offer` (decision 0114): the origin of the page it was sent
   * from, and its values. The offer ends with it: one taken already,
   * dismissed or expired fails as `invalid-target`.
   */
  Rpc.make("logins.take", {
    payload: { ...tab, offer: BrowserLoginOffer },
    success: BrowserLoginTaken,
    error: BrowserHostError,
  }),
  /**
   * The same login as `logins.take`, for the server to compare with the saved
   * ones before the person is asked to save it: the offer stays.
   */
  Rpc.make("logins.read", {
    payload: { ...tab, offer: BrowserLoginOffer },
    success: BrowserLoginTaken,
    error: BrowserHostError,
  }),
  /**
   * Fills the form of the field that has the focus with a saved address,
   * for a bot, checked beside the page right before: the page is at `url`
   * and loaded, and the focus, through open shadow roots, is on a field of
   * the top frame that an address fills. Every field of its form that is
   * shown, takes input and is empty takes the value it asks for, the
   * focused one whatever it holds, and the page hears an input and a change
   * as from a browser's own autofill. Nothing is sent. The values are never logged, returned or kept. A host
   * that shows the tab in a window of its own holds the person's input there
   * until the fill ends, as for `tab.fill`.
   */
  Rpc.make("tab.fillForm", {
    payload: { ...tab, url: BrowserAddress, values: BrowserFormValues },
    success: BrowserFormFillResult,
    error: BrowserHostError,
  }),
  /**
   * Fills the form of the field the person asked from, for the person, who
   * picked a saved address in the app (decision 0144), as `tab.fillForm`
   * fills one, and gives the page the keys again. A card is filled only
   * after the person's yes to it there (`tab.confirmCard`), into the frames
   * Chromium's autofill would fill (decision 0146), and nothing is asked.
   */
  Rpc.make("tab.autofill", {
    payload: { ...tab, url: BrowserAddress, values: BrowserFormValues },
    success: BrowserFormFillResult,
    error: BrowserHostError,
  }),
  /**
   * Asks the person, on the computer, whether the card `label` names may be
   * filled into the card field they asked from (decision 0146), and answers
   * once they do, however long that takes. A yes lets the next
   * `tab.autofill` there fill that card, once, without asking again; it
   * lapses when they move to another field or the page moves on.
   */
  Rpc.make("tab.confirmCard", {
    payload: { ...tab, label: Schema.String.check(Schema.isMaxLength(300)) },
    success: BrowserCardConfirmResult,
    error: BrowserHostError,
  }),
  /**
   * The address the person sent in the tab and chose to save, which the host
   * offered as `offer` (decision 0144): the origin of the page it was sent
   * from, and its values. The offer ends with it: one taken already,
   * dismissed or expired fails as `invalid-target`.
   */
  Rpc.make("forms.take", {
    payload: { ...tab, offer: BrowserFormOffer },
    success: BrowserFormTaken,
    error: BrowserHostError,
  }),
  /** The same address as `forms.take`, for the server to compare with the saved ones: the offer stays. */
  Rpc.make("forms.read", {
    payload: { ...tab, offer: BrowserFormOffer },
    success: BrowserFormTaken,
    error: BrowserHostError,
  }),
  /** Whether a tap at the point lands in a field that takes text. */
  Rpc.make("tab.probe", {
    payload: { ...tab, x: Schema.Finite, y: Schema.Finite },
    success: Schema.Struct({ editable: Schema.Boolean }),
    error: BrowserHostError,
  }),
  /**
   * A file for a bot's upload. The host keeps it until the tab closes and
   * answers the path to give `upload` in `tab.act`.
   */
  Rpc.make("files.put", {
    payload: { ...tab, name: BrowserFileName, bytes: FileBytes },
    success: Schema.Struct({ path: Schema.String }),
    error: BrowserHostError,
  }),
  /**
   * The bytes of a download `download.finished` reported, in order, in
   * chunks of at most `BROWSER_DOWNLOAD_CHUNK_BYTES`, so no message passes
   * the server's limit on what a socket sends it. The host lets the file go
   * once it answers: a download already taken, or never reported, fails as
   * `invalid-target`.
   */
  Rpc.make("download.take", {
    payload: { download: BrowserDownloadId },
    success: FileChunk,
    error: BrowserHostError,
    stream: true,
  }),
  /** Every cookie the shared sign-ins hold on this host. */
  Rpc.make("cookies.read", {
    success: Schema.Struct({ cookies: Schema.Array(BrowserCookie) }),
    error: BrowserHostError,
  }),
  /** Sets and removes cookies. The host reports none of it back as `cookies.changed`. */
  Rpc.make("cookies.write", {
    payload: { changes: BrowserCookieChanges },
    error: BrowserHostError,
  }),
  /**
   * Reads origins' storage; `indexedDb` adds their databases. An origin whose
   * databases hold a value `BrowserIndexedDb` cannot carry (a `CryptoKey`, a
   * `Blob`) comes back without `indexedDb`: not read, rather than read wrong.
   */
  Rpc.make("storage.read", {
    payload: { origins: Schema.Array(Schema.String), indexedDb: Schema.Boolean },
    success: Schema.Struct({ origins: Schema.Array(BrowserOriginStorage) }),
    error: BrowserHostError,
  }),
  /**
   * Replaces each given origin's `localStorage`, and its databases where
   * given. `waiting` names the origins it wrote nothing of: their databases
   * needed a version change that a page of the origin may hold back, so the
   * host waits for none and the server writes them again later. Every other
   * origin given was written.
   */
  Rpc.make("storage.write", {
    payload: { origins: Schema.Array(BrowserOriginStorage) },
    success: BrowserStorageWritten,
    error: BrowserHostError,
  }),
  /**
   * Deletes what the shared sign-ins' store keeps for these origins, or for
   * every origin, besides cookies: `localStorage`, IndexedDB, cache storage,
   * service workers and the rest of their site data. Each open tab of them
   * loses its `sessionStorage` too, and a tab whose page is of one of them
   * loads again, so no page keeps a sign-in in its memory. For signing out:
   * a host with `storage` takes it. The host reports none of it back.
   */
  Rpc.make("storage.clear", {
    payload: {
      clear: Schema.Union([
        Schema.Struct({ origins: Schema.Array(Schema.String) }),
        Schema.Struct({ all: Schema.Literal(true) }),
      ]),
    },
    error: BrowserHostError,
  }),
  /**
   * For a host with `storeExtensions`: the extensions from the Chrome Web
   * Store it has, each with whether it runs, at once and again whenever
   * they change, until the connection ends.
   */
  Rpc.make("extensions.store", {
    success: Schema.Array(BrowserHeldExtension).check(
      Schema.isMaxLength(MAX_BROWSER_STORE_EXTENSIONS),
    ),
    error: BrowserHostError,
    stream: true,
  }),
  /**
   * For a host with `extensionChanges`: adds and removes the extensions the
   * person said yes to on bots' cards. Each to add comes from the store, as
   * the person's own add does, and is added only within what its card
   * showed. One already there, from wherever, is left as it is; only one
   * from the store is removed. `retry` names those the store did not answer
   * for, to give again at the next connection; `refused`, those whose
   * version from the store now asks for more than the card showed, which
   * are not added.
   */
  Rpc.make("extensions.change", {
    payload: BrowserExtensionChanges,
    success: Schema.Struct({
      retry: Schema.Array(BrowserExtensionId).check(
        Schema.isMaxLength(MAX_BROWSER_STORE_EXTENSIONS),
      ),
      refused: Schema.Array(BrowserExtensionId).check(
        Schema.isMaxLength(MAX_BROWSER_STORE_EXTENSIONS),
      ),
    }),
    error: BrowserHostError,
  }),
  /**
   * For a host with `extensionChanges`: the card of `id`, an extension from
   * the store it has, read from its own copy as its review reads one, for a
   * bot's ask to remove it. Fails `unsupported` for one it does not have.
   */
  Rpc.make("extensions.card", {
    payload: { id: BrowserExtensionId },
    success: BrowserExtensionCard,
    error: BrowserHostError,
  }),
  /**
   * For a host with `extensionSites`: the extensions its shared tabs run
   * now, and for `site`, whether each one with a switch of its own for a
   * site is on there.
   */
  Rpc.make("extensions.read", {
    payload: { site: Schema.NullOr(BrowserSiteHost) },
    success: Schema.Array(BrowserHostExtension).check(
      Schema.isMaxLength(MAX_BROWSER_STORE_EXTENSIONS),
    ),
    error: BrowserHostError,
  }),
  /**
   * For a host with `extensionSites`: turns `extension` on or off for
   * `site`, in every shared tab of it, through the extension's own switch.
   * A page already open takes it as it next loads. Fails `unsupported` for
   * an extension with no such switch, or one it does not run.
   */
  Rpc.make("extensions.site", {
    payload: { extension: BrowserExtensionId, site: BrowserSiteHost, on: Schema.Boolean },
    error: BrowserHostError,
  }),
);
