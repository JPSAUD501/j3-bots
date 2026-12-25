// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- Electron asks where a download goes, and tells that it finished, in callbacks that want an answer at once.
// Placing a download by who began it follows T3 Code v0.1.13,
// apps/desktop/src/preview/DesktopBrowserHost.ts (`placeDownload`, MIT License,
// Copyright (c) 2026 T3 Tools Inc.; see apps/desktop/NOTICE). Changed here: a bot's
// download is kept for the server to take, and the person's is the app's to place
// (`downloads.ts`).
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import {
  addressOf,
  driverTabCalls,
  helloEvents,
  type IconNetwork,
  makeIconFetch,
  makeSiteIcons,
  type PageHost,
  type SiteIcons,
  withoutDataPayload,
} from "@j3-bots/browser";
import {
  BROWSER_HOST_PROTOCOL_VERSION,
  type BrowserCookie,
  BrowserDownloadId,
  BrowserHostError,
  type BrowserHostEvent,
  type BrowserHostHello,
  type BrowserFormOffer,
  type BrowserLoginOffer,
  BrowserSignInAsked,
  BrowserPageState,
  type BrowserHeldExtension,
  type BrowserTabGroup,
  type BrowserTabGroupAsked,
  type BrowserTabIcon,
  BrowserTabRef,
  type BrowserViewArea,
  DEFAULT_BROWSER_TIMEOUT_MS,
  type DeviceId,
  MAX_ATTACHMENT_SIZE,
} from "@j3-bots/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as PubSub from "effect/PubSub";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import {
  app,
  BaseWindow,
  type ClearDataOptions,
  type ClearStorageDataOptions,
  type DownloadItem,
  type HandlerDetails,
  type Rectangle,
  type Session,
  session as electronSession,
  type WebContents,
  WebContentsView,
  webContents as allWebContents,
} from "electron";
import type {
  BrowserPresence,
  DesktopSiteSignIn,
  PointerVerbs,
  SitePrompt,
} from "@j3-bots/desktop-bridge";
import { cookieKeyOf, makeCookieLedger } from "./cookies.ts";
import type { DownloadSource } from "./downloads.ts";
import { freeName, savedName } from "./files.ts";
import { framesOf } from "./frames.ts";
import { followIcon } from "./icons.ts";
import { BROWSER_PARTITION, PRIVATE_PARTITION_PREFIX, pageMayGo } from "./policy.ts";
import { makeTabDrawing, type TabDrawing } from "./presence.ts";
import { makeSignIns, type SignIns } from "./probe.ts";
import { type FieldAsked, type FormOfferShown, type TabForms, watchForms } from "./forms.ts";
import { type LoginOfferShown, type TabLogins, watchLogins } from "./logins.ts";
import { serveLeaving } from "./pageDialogs.ts";
import { type PopupPlace, popupPlace } from "./pagePopups.ts";
import { type SignInLogin, type TabSignIn, watchSiteSignIn } from "./siteSignIn.ts";
import { adoptable, type DesktopTab, type TabPage, takeTab, type WindowAsked } from "./tab.ts";
import type { PageKept, PageSleep } from "./pageSleep.ts";
import { everyPageOf, historyOf, shownPage, type TabHistory } from "./tabHistory.ts";
import { makeViewerArea, type ViewerArea } from "./viewerArea.ts";
import { appUserAgent, chromiumUserAgent } from "./userAgent.ts";

// The desktop app's own browser (decision 0110): tabs in views of the app,
// in one persistent partition that holds the shared sign-ins, which the J3
// Bots server drives through the page host protocol. The private windows'
// tabs share one partition, in memory, which is forgotten with the last of
// them and never used again (decision 0169). It says
// what it is (decision 0112): Electron's own user agent and client hints,
// with the app's name, and requests as Electron sends them.

/** What happened to a tab, as the app's own view of the browser hears it: private tabs too. */
export type LocalBrowserEvent =
  | {
      readonly type: "opened";
      readonly tab: DesktopTab;
      readonly opener: BrowserTabRef | null;
      readonly background: boolean;
      /** The window of its own its page's opener asked for, in front of the person. */
      readonly popup: PopupPlace | null;
      /** The group of tabs the bot that opened it asked it to go in. */
      readonly group: BrowserTabGroupAsked | null;
      /** It slept, and woke on another page than the one it had: someone visits it. */
      readonly visits: boolean;
    }
  | { readonly type: "changed"; readonly tab: DesktopTab; readonly page: BrowserPageState }
  /**
   * The tab closed: `history`, its pages as it closed, for a shared tab to
   * open again. `crashed` when its page's process went, which the person
   * did not ask for; `title`, its page's as it went.
   */
  | {
      readonly type: "closed";
      readonly tab: BrowserTabRef;
      readonly history: TabHistory | null;
      readonly crashed: boolean;
      readonly title: string;
    }
  /**
   * The tab sleeps: its page is gone, and opens again once the tab is used (`wake`). `cutShort`:
   * its page was on its way back and nothing came, or the person stopped what woke it.
   */
  | { readonly type: "slept"; readonly tab: BrowserTabRef; readonly cutShort: boolean }
  /** A bot is filling the tab's page with a secret: the person's input there waits until it ends. */
  | { readonly type: "held"; readonly tab: BrowserTabRef; readonly held: boolean }
  /** The tab's offer to save a login or an address the person sent came or went (decisions 0114, 0144). */
  | { readonly type: "offered"; readonly tab: BrowserTabRef }
  /** What the tab's page asks the person came or went (pageDialogs.ts). */
  | { readonly type: "asked"; readonly tab: BrowserTabRef }
  /** A login or an address the person picked was put into the tab's page: the keys go there, to its field. */
  | { readonly type: "filled"; readonly tab: BrowserTabRef }
  /**
   * The person is in a field of the tab's page that an address fills, at
   * `box` in the page's viewport, or left it (null): where the app lists the
   * saved addresses (decision 0144).
   */
  | { readonly type: "formField"; readonly tab: BrowserTabRef; readonly asked: FieldAsked | null }
  /** A bot came on the tab, or left it. */
  | { readonly type: "automated"; readonly tab: BrowserTabRef; readonly automated: boolean };

/**
 * A shared tab with no page: one of the last run not used yet, or one put to
 * sleep to give its memory back. It keeps its place and what it shows of
 * itself, and opens on its pages again under its ref once it is used.
 */
export interface SleepingTab {
  readonly ref: BrowserTabRef;
  /** The address of the page it opens on: empty for the blank page. */
  readonly url: string;
  readonly title: string;
  /** Its pages as a tab opened again takes them, which may be kept in a file. */
  readonly history: TabHistory | null;
  /** All of its pages, whole, which it wakes on. */
  readonly pages: TabHistory | null;
  readonly icon: BrowserTabIcon | null;
  /** A bot is on it. */
  readonly automated: boolean;
  readonly muted: boolean;
  /** The `WebContents` id its page had, or one no page has: what the extensions know the tab by. */
  readonly pageId: number;
  /** It wakes: a page is on its way, and the tab stays as it slept until that page comes. */
  readonly waking: { readonly to: WakesTo } | null;
}

/**
 * Where a sleeping tab goes as it wakes: its page, for one who needs it
 * there; or where someone takes the tab, in place of wherever it was going:
 * the page at a place of its `pages`, its own as a reload has it, or an
 * address.
 */
export type WakesTo =
  | "page"
  | { readonly entry: number }
  | { readonly url: string; readonly bare?: boolean };

/** The pages of a sleeping tab as Back and Forward count from: from the one it wakes on, if it goes to one. */
export const headedPages = ({
  pages,
  waking,
}: Pick<SleepingTab, "pages" | "waking">): TabHistory | null =>
  pages !== null && waking !== null && typeof waking.to === "object" && "entry" in waking.to
    ? { pages: pages.pages, index: waking.to.entry }
    : pages;

/** The page `step` from the one a sleeping tab is on or going to, or `null` where there is none. */
export const entryBeside = (
  asleep: Pick<SleepingTab, "pages" | "waking">,
  step: 1 | -1,
): WakesTo | null => {
  const headed = headedPages(asleep);
  return headed?.pages[headed.index + step] === undefined ? null : { entry: headed.index + step };
};

/** The desktop's browser, for the server's link and for the app's own view of it. */
export interface DesktopBrowser {
  /** The page host the server drives over one link, as the device `device`: for as long as the scope lives. */
  readonly hostFor: (device: DeviceId) => Effect.Effect<PageHost, never, Scope.Scope>;
  readonly tab: (ref: BrowserTabRef) => DesktopTab | undefined;
  /** The tab `ref` while it sleeps, its page on its way back included. */
  readonly asleep: (ref: BrowserTabRef) => SleepingTab | undefined;
  /**
   * Puts the shared tab `ref` to sleep, once its page said what it keeps and
   * if `may` still says so then: answers whether it sleeps.
   */
  readonly sleep: (ref: BrowserTabRef, may: () => boolean) => Effect.Effect<boolean>;
  /**
   * Has `ref`, if it sleeps, go `to` where it is asked, by the person where that is not its page.
   * It sleeps on as it was until a page comes, or fails: then it is awake, with that page to load
   * in its own time. Where nothing comes, as of a download or a load stopped, it goes on sleeping,
   * and this fails. Answers whether the tab went there: not when it was awake, or a page had come.
   */
  readonly wake: (ref: BrowserTabRef, to?: WakesTo) => Effect.Effect<boolean, BrowserHostError>;
  /** Stops the load that wakes `ref`: until a page came, the tab sleeps on as it was. */
  readonly stopWaking: (ref: BrowserTabRef) => void;
  /**
   * The tabs that hold `ref`'s page by `window.opener`, or that its page holds so: a sign-in in a
   * pop-up ends by one telling the other, and neither opens again to the other.
   */
  readonly heldByOpener: (ref: BrowserTabRef) => boolean;
  /** Whether a browser help card waits on the tab, for the person to find its page as the bot left it. */
  readonly helpWaits: (ref: BrowserTabRef) => boolean;
  /** Mutes the sleeping tab `ref`, or no longer: it wakes so. */
  readonly muteAsleep: (ref: BrowserTabRef, muted: boolean) => void;
  /** The icon the tab shows: its site's, once its page named one. */
  readonly icon: (ref: BrowserTabRef) => BrowserTabIcon | null;
  /** The icon kept for a page's site, from the shared tabs: never a private tab's. */
  readonly siteIcon: (url: string) => BrowserTabIcon | null;
  /** The device whose server has heard of the tab: the next launch names it opened again to that one alone. */
  readonly heardBy: (ref: BrowserTabRef) => DeviceId | null;
  /** The server no longer takes the device: no server has heard of the tabs, and the next launch opens them as new. */
  readonly forgetHeard: () => void;
  readonly tabs: () => ReadonlyArray<DesktopTab>;
  /** The tab whose page `contents` is. */
  readonly tabOf: (contents: WebContents) => DesktopTab | undefined;
  /**
   * The tab the person answers the page of `ref` in: its own; or, for a pop-up no window draws yet,
   * as its first page has to come before it can be driven, the one it opened from, `null` once that
   * closed.
   */
  readonly askedIn: (ref: BrowserTabRef) => BrowserTabRef | null;
  readonly local: Stream.Stream<LocalBrowserEvent>;
  /**
   * A tab the person opens in the app, at `url` or blank, or on the pages of
   * `history`, as a tab opened again or duplicated: in the private partition
   * when `private`, once the page shown comes.
   */
  readonly openForPerson: (options: {
    readonly url?: string | undefined;
    readonly private: boolean;
    readonly history?: TabHistory | undefined;
    /** The ref the window that asks named it by; one some tab has already is refused. */
    readonly ref?: BrowserTabRef | undefined;
  }) => Effect.Effect<DesktopTab, BrowserHostError>;
  /**
   * A shared tab the app had as it last ran, back under its ref, asleep on
   * the pages of `history`, else at `url` or blank. `device`: the one whose
   * server had it, which alone hears that it is opened again, or null.
   * Answers whether it is back: not one that is open already.
   */
  readonly restore: (options: {
    readonly ref: BrowserTabRef;
    readonly url: string;
    readonly history: TabHistory | null;
    readonly icon: BrowserTabIcon | null;
    readonly automated: boolean;
    readonly muted: boolean;
    readonly device: DeviceId | null;
  }) => boolean;
  /**
   * A tab whose page crashed, opened again under its ref, on the pages of
   * `history`, else at `url`, in a page of its own: the server, which kept a
   * shared one for the bots on it, takes it back as it is told it opened.
   */
  readonly revive: (options: {
    readonly ref: BrowserTabRef;
    readonly private: boolean;
    readonly url: string;
    /** The person gave `url` with no scheme. */
    readonly bare: boolean;
    readonly history: TabHistory | null;
  }) => Effect.Effect<DesktopTab, BrowserHostError>;
  /** Closes the tab, whatever its page says: whether it may is asked of the page first (`dialogs`). */
  readonly close: (ref: BrowserTabRef) => Effect.Effect<void>;
  /** The tab the person has in front of them, or none. */
  readonly focus: (ref: BrowserTabRef | null) => Effect.Effect<void>;
  /**
   * The group each tab is in on the strip now, or none: the server hears of
   * each shared tab whose group changed (decision 0182).
   */
  readonly grouped: (
    tabs: ReadonlyArray<{ readonly ref: BrowserTabRef; readonly group: BrowserTabGroup | null }>,
  ) => Effect.Effect<void>;
  /**
   * Shows the tab in `window` at `bounds`, in the window's own coordinates,
   * moving its view there if another window had it.
   */
  readonly show: (ref: BrowserTabRef, window: BaseWindow, bounds: Rectangle) => void;
  /** Hides the tab's view where it is: a hidden view keeps its page, and paints when watched. */
  readonly hide: (ref: BrowserTabRef) => void;
  /**
   * Hides the tab's view under something of its window, a still of it in its
   * place: the tab stays on the person's screen, so a bot's action there
   * still waits for its pointer, and the page keeps drawing it.
   */
  readonly cover: (ref: BrowserTabRef) => void;
  /** Moves every tab `window` holds aside, hidden, before the window goes or hides. */
  readonly evacuate: (window: BaseWindow) => void;
  /** Takes the tabs the shelf keeps into `window`, back on the person's screen, where the shelf stays hidden. */
  readonly unshelve: (window: BaseWindow) => void;
  /** The person used the tab from the app's own controls: its address, back or forward. */
  readonly personUsed: (ref: BrowserTabRef) => Effect.Effect<void>;
  /** The tab's offer to save a login the person sent there (decision 0114), without its password. */
  readonly loginOffer: (ref: BrowserTabRef) => LoginOfferShown | null;
  /** The person turned the tab's offer down. */
  readonly dismissLoginOffer: (ref: BrowserTabRef, offer: BrowserLoginOffer) => void;
  /** The sign-in a site or the proxy asks for over HTTP in the tab (decision 0162), while it waits. */
  readonly signIn: (ref: BrowserTabRef) => DesktopSiteSignIn | null;
  /** The person signs in where the tab asks, with what they typed. */
  readonly answerSignIn: (ref: BrowserTabRef, id: string, login: SignInLogin) => void;
  /** The person cancelled the tab's sign-in: the site shows its refusal. */
  readonly cancelSignIn: (ref: BrowserTabRef, id: string) => void;
  /**
   * Puts a strong password, made here, into the new password field the
   * person is in on the tab's page, from the list under it (decision 0114).
   */
  readonly suggestPassword: (ref: BrowserTabRef) => Effect.Effect<void>;
  /** The tab's offer to save an address the person sent there (decision 0144), as the line that names it. */
  readonly formOffer: (ref: BrowserTabRef) => FormOfferShown | null;
  /** The person turned the tab's offer to save an address down. */
  readonly dismissFormOffer: (ref: BrowserTabRef, offer: BrowserFormOffer) => void;
  /** Who is on the tabs, from the main window's page: each tab on screen shows their pointers in its page. */
  readonly presence: (tabs: BrowserPresence) => Effect.Effect<void>;
  /**
   * Empties the shared sign-ins: the server no longer takes this device.
   * Fails when they were not emptied, and they are emptied again as the
   * browser next starts.
   */
  readonly forgetSignIns: Effect.Effect<void, BrowserHostError>;
  /**
   * Adds `cookies`, brought in from another browser, to the shared sign-ins,
   * which then reach the server as a site's own changes do. A cookie the
   * sign-ins hold already, by its key, is kept as it is. Answers the
   * cookies added.
   */
  readonly bringInSignIns: (
    cookies: ReadonlyArray<BrowserCookie>,
  ) => Effect.Effect<ReadonlyArray<BrowserCookie>, BrowserHostError>;
}

/** How many cookies brought in from another browser are written at once. */
const IMPORT_BATCH = 100;
/** How long cookie changes gather before they are sent: a sign-in sets many at once. */
const COOKIE_BATCH_MS = 1_000;
/** How often the storage of the shared tabs' origins is offered to read again. */
const STORAGE_EVERY_MS = 5 * 60_000;

/**
 * What signing out clears besides cookies, as Electron names it: the site
 * data a sign-in may be kept in. Of every origin, by `clearStorageData`...
 */
const CLEARED_STORAGE: NonNullable<ClearStorageDataOptions["storages"]> = [
  "filesystem",
  "indexdb",
  "localstorage",
  "serviceworkers",
  "cachestorage",
];
/** ...and of some, by `clearData`, which also reaches an origin embedded in another site's page. */
const CLEARED_DATA: NonNullable<ClearDataOptions["dataTypes"]> = [
  "fileSystems",
  "indexedDB",
  "localStorage",
  "serviceWorkers",
  "cache",
];

/** How long a page may take to drop its `sessionStorage`: one held by a dialog answers nothing. */
const SESSION_CLEAR_MS = 2_000;

/** How long a step of the server's waits for the page of the tab it woke to come: a site may not answer. */
const WOKEN_PAGE_MS = 30_000;
/** How long it then waits for that page to load. */
const WOKEN_LOAD_MS = 10_000;
/** How long a page asked whether it may go may take to load nothing again: it is asked by a navigation. */
const ASKED_MS = 2_000;

/**
 * How long the page of a tab that sleeps on stays, once what it went to brought nothing: Electron
 * tells of a download only after its page's load is over, and of its page only while it is there
 * (verified on Linux, Electron 44).
 */
const DOWNLOAD_TOLD_MS = 5_000;

/** Resolves once `contents` loads nothing. */
export const loaded = (contents: WebContents) =>
  Effect.callback<void>((resume) => {
    if (contents.isDestroyed() || !contents.isLoading()) return resume(Effect.void);
    const done = () => resume(Effect.void);
    contents.once("did-stop-loading", done);
    contents.once("destroyed", done);
    return Effect.sync(() => {
      contents.off("did-stop-loading", done);
      contents.off("destroyed", done);
    });
  });

/** Where the ids of tabs that had no page yet begin (`pageId`): far past those Electron counts up for pages. */
const PAGELESS_IDS_FROM = 2 ** 30;

/** 128 random bits, as the protocol asks of a ref a host mints. */
const randomId = (bytes = 16) =>
  Buffer.from(SecureRandom.randomBytesUnsafe(bytes)).toString("base64url");
/**
 * The size of a tab no window shows: its page's viewport. A view aside
 * takes its size from its own bounds, not from the window it waits in: the
 * shelf is a single pixel.
 */
const SHELF_SIZE = { width: 1280, height: 800 };

/** The page that `contents` holds as its `window.opener`, if it is there still. */
const openedBy = (contents: WebContents) =>
  contents.opener === null ? undefined : allWebContents.fromFrame(contents.opener);

const mintRef = () => BrowserTabRef.make(randomId());
const mintDownload = () => BrowserDownloadId.make(randomId());
const samePage = Schema.toEquivalence(BrowserPageState);
const decodeSignInAsked = Schema.decodeUnknownOption(BrowserSignInAsked);

/** A file call of Node's that failed: its `code`, as `EXDEV`, and what it said. */
interface FileFailure {
  readonly code: string | null;
  readonly detail: string;
}
const fileFailure = (cause: unknown): FileFailure => ({
  code:
    cause instanceof Error && "code" in cause && typeof cause.code === "string" ? cause.code : null,
  detail: String(cause),
});

const failed = (reason: BrowserHostError["reason"], detail?: string) =>
  new BrowserHostError(
    detail === undefined ? { reason } : { reason, detail: detail.slice(0, 500) },
  );

type HostPlatform = BrowserHostHello["platform"];

const platformOf = (): HostPlatform["os"] =>
  process.platform === "darwin" ? "darwin" : process.platform === "win32" ? "win32" : "linux";
const archOf = (): HostPlatform["arch"] => (process.arch === "arm64" ? "arm64" : "x64");

/** The sessions of the browser's partitions, shared and private. */
const browserSessions = new WeakSet<Session>();

/**
 * How the browser's Chromium starts, set before the app is ready (decision
 * 0112). FedCM is off: Electron implements no account chooser for it, so a
 * page's request fails and a "Sign in with Google" button does nothing.
 * Without it the API is truthfully absent, and such buttons fall back to
 * their pop-up, as in browsers without FedCM.
 *
 * So are the File System Access pickers (decision 0115): Electron answers
 * whether a site may read or write a file it was given from the
 * permission check alone, called with no page, so what the person picked
 * could not be told from what a site kept from before, nor a bot's tab
 * from theirs. Without them sites open a file with the file chooser and
 * save it as a download, as in Firefox and Safari. A site's own private
 * files (`navigator.storage.getDirectory`) stay.
 *
 * Nor does Chromium answer for this computer on the local network (mDNS). It
 * would from the moment any page readied a call, so as to give the page a
 * made-up name in place of the computer's address there, and Windows asks
 * the person about it over the whole screen: the first thing to show as a
 * bot on the screen begins to hear them (decision 0195). `hideLocalAddress`
 * keeps the address from the web instead.
 *
 * Every session's agent is the one Chromium sends (decision 0151), so the
 * browser's partitions, their extensions' workers and the Web Store's
 * requests name no `Electron/`. Returns the app's own agent (`userAgent.ts`),
 * which the app's default session takes once the app is ready.
 */
export const setBrowserSwitches = (): string => {
  app.commandLine.appendSwitch("disable-blink-features", "FedCm,FileSystemAccessLocal");
  // Chromium on Linux speaks only through speech-dispatcher, and only when told to: without
  // it, a page's `speechSynthesis` has no voice, reader mode's reading aloud included.
  if (process.platform === "linux") app.commandLine.appendSwitch("enable-speech-dispatcher");
  app.commandLine.appendSwitch("disable-features", "WebRtcHideLocalIpsWithMdns");
  const own = appUserAgent(app.userAgentFallback, app.getVersion());
  app.userAgentFallback = chromiumUserAgent(process.platform, process.versions.chrome);
  return own;
};

/**
 * Keeps this computer's address on its own network from a site that readies
 * a call: `setBrowserSwitches` turns off the name Chromium gives in its place.
 */
export const hideLocalAddress = (contents: WebContents): void =>
  contents.setWebRTCIPHandlingPolicy("default_public_interface_only");

/** Whether `session` is one of the browser's: its pages are the browser's tabs, not the app's. */
export const isBrowserSession = (session: Session): boolean => browserSessions.has(session);

/** What answers the pages of the browser's partitions when they ask to use something (decision 0115). */
export interface BrowserPermissions {
  /** Answers what the pages of `session` ask: a private partition's with decisions of its own. */
  readonly prepare: (session: Session, isPrivate: boolean) => void;
  /**
   * A bot came on `tab`, or left it: while one is on, its page is asked
   * nothing, and holds nothing a bot may not have, once this ends.
   */
  readonly automation: (tab: DesktopTab, automated: boolean) => Effect.Effect<void>;
  /** What the person is asked in the tab `ref` now. */
  readonly asking: (ref: BrowserTabRef) => SitePrompt | null;
}

/** Whether two of a tab's groups are the same as the server would list them. */
const sameGroup = (a: BrowserTabGroup | null, b: BrowserTabGroup | null): boolean =>
  a === null || b === null ? a === b : a.id === b.id && a.title === b.title && a.color === b.color;

interface Entry {
  readonly tab: DesktopTab;
  readonly session: Session;
  readonly scope: Scope.Closeable;
  /** Whether the server hears of it: every shared tab, and never a private one. */
  readonly reported: boolean;
  /** The tab's files for a bot's upload. */
  readonly files: string;
  /** The files the server sent for this tab: an upload may give the page these and nothing else. */
  readonly sent: Set<string>;
  /**
   * The origins its frames came to since they were last offered to read: an
   * embedded sign-in's frame may be gone before the tab is looked at again.
   */
  readonly visited: Set<string>;
  /** The bots' pointers in its page. */
  readonly drawing: TabDrawing;
  /** Its site's icon, as the tab shows it now. */
  icon: BrowserTabIcon | null;
  /** The group the strip has it in, as the server was last told. */
  group: BrowserTabGroup | null;
  /** The area of the viewer who holds it from another device: never while the person here uses it. */
  readonly viewer: ViewerArea;
  /**
   * The device whose server had it as the app last ran, until that server is
   * told it is open again: it was opened again under its ref.
   */
  restoredFor: DeviceId | null;
  /** The device whose server has heard of it, the next launch's to name it restored to. */
  heardBy: DeviceId | null;
  /** A browser help card waits on it. */
  helpWaits: boolean;
  /** The person's logins in it: a shared tab's alone. */
  readonly logins: TabLogins | null;
  /** The person's addresses in it: a shared tab's alone. */
  readonly forms: TabForms | null;
  /** Sign-ins a site or the proxy asks for over HTTP in it (decision 0162). */
  readonly signIn: TabSignIn;
  /** What its pages kept before it last slept, until the first of each origin has it back. */
  readonly kept: PageKept;
  ended: boolean;
}

/** A sleeping tab as the host keeps it. */
interface Asleep {
  readonly ref: BrowserTabRef;
  readonly url: string;
  readonly title: string;
  readonly history: TabHistory | null;
  readonly pages: TabHistory | null;
  readonly icon: BrowserTabIcon | null;
  readonly pageId: number;
  /** The size its page had, which it wakes at where no window says another. */
  readonly size: PageSize | null;
  /** The area a viewer elsewhere asked for, which it wakes at. */
  area: BrowserViewArea | null;
  automated: boolean;
  muted: boolean;
  /** As an `Entry`'s. */
  group: BrowserTabGroup | null;
  restoredFor: DeviceId | null;
  heardBy: DeviceId | null;
  helpWaits: boolean;
  /** What its pages kept in their `sessionStorage`, which Electron drops with the page. */
  readonly kept: PageKept;
  /** Its page still goes: a wake waits for it. */
  going: Deferred.Deferred<void> | null;
  waking: {
    readonly to: WakesTo;
    readonly done: Deferred.Deferred<void, BrowserHostError>;
    readonly fiber: Fiber.Fiber<void>;
  } | null;
  /** The page on its way, until it is the tab's. */
  coming: {
    readonly view: WebContentsView;
    readonly contents: WebContents;
    readonly scope: Scope.Closeable;
    /** The sign-ins its page asks for as it loads. */
    signIn: TabSignIn | null;
    /** The tab as it is to be, once it can go anywhere. */
    entry: Entry | null;
    /** What it went to brought, once it did. */
    page: "comes" | "came" | "none";
  } | null;
}

/** How a sleeping tab wakes. */
interface Waking {
  readonly asleep: Asleep;
  readonly to: WakesTo;
  /**
   * The bot's navigation that takes it `to`; `server` where the server needs its page, for a bot or
   * a viewer elsewhere; none for the person's.
   */
  readonly through: ((tab: DesktopTab) => Effect.Effect<void>) | "server" | null;
}

/** A page's viewport, in the window's own pixels. */
interface PageSize {
  readonly width: number;
  readonly height: number;
}

/** The downloads of the browser the app takes: the person's, and a bot's the server does not keep. */
export interface HostDownloads {
  /** Places and lists the person's download as it begins (`downloads.ts`). */
  readonly person: (item: DownloadItem, from: DownloadSource) => void;
  /** Lists a bot's download on `tab` as it begins: the server keeps it. */
  readonly bot: (item: DownloadItem, tab: BrowserTabRef) => void;
  /** The folder the person's downloads go to, where a bot's file too large for the server goes too. */
  readonly folder: () => string;
  /**
   * Told that a bot's download, too large for the server, is now the
   * person's: at `file`, in their downloads; null when it could not be put
   * there, and is gone.
   */
  readonly handedOver: (item: DownloadItem, file: string | null) => void;
  /** The private partition is forgotten with the last private tab: so are its downloads. */
  readonly privateEnded: () => void;
}

/**
 * The desktop's browser, for as long as the scope lives. A tab is born
 * hidden in a window that is never shown, and the app shows it where it
 * wants (`show`). `scratch` is a folder of its own for the files the
 * browser keeps for a moment: a bot's uploads and downloads. While a tab is
 * shown, its page draws the bots on it (`presence`), with `drawing`.
 */
export const makeDesktopBrowser = (options: {
  readonly scratch: string;
  /** The script that draws the bots' pointers in a page: the web client's `presence.js`. */
  readonly drawing: string;
  /** What a bot's pointer says it is about to do, in the app's language as it is now. */
  readonly pointerVerbs: () => PointerVerbs;
  /** What the app does with the downloads the server does not take. */
  readonly downloads: HostDownloads;
  /**
   * The app's windows on the person's screen, where no window can be on
   * screen out of their sight: on Wayland, the compositor places every
   * window and lists it. Given, the shelf stays hidden, and the tabs no
   * window shows wait hidden in one of these instead, where a hidden view
   * paints while it is watched or driven. Left out, the shelf stays shown.
   */
  readonly onScreen?: () => ReadonlyArray<BaseWindow>;
  /**
   * Where a site's icon may be fetched from: the public internet alone
   * unless said, as a check whose fake sites are on the loopback says.
   */
  readonly iconNetwork?: IconNetwork;
  /** What the pages may use. */
  readonly permissions: BrowserPermissions;
  /** Told of each session of the browser's as it is made ready for pages: the shared one and each private one. */
  readonly sessionReady?: (session: Session) => void;
  /**
   * Where extensions from the Chrome Web Store run in the shared tabs
   * (decision 0129): those that run, as they change, which the server is
   * told of (`extensions.store`), and the changes the person said yes to on
   * bots' cards, which it hands here. Left out where extensions cannot run:
   * the host tells of none and takes none.
   */
  readonly storeExtensions?: {
    readonly held: Stream.Stream<ReadonlyArray<BrowserHeldExtension>>;
    readonly change: PageHost["changeExtensions"];
    readonly card: PageHost["extensionCard"];
  };
  /**
   * The extensions that run in the shared tabs, and each one's own switch
   * for a site. Left out, the host says nothing of them.
   */
  readonly extensions?: Pick<PageHost, "readExtensions" | "extensionSite">;
  /**
   * Whether the person, asked on this computer, lets a saved card be filled
   * into `tab`'s page (decision 0146): the card named by `label`.
   */
  readonly confirmCard: (tab: BrowserTabRef, label: string) => Effect.Effect<boolean>;
  /**
   * A step of the server's is about to read or act on `tab`'s page: what the
   * app shows over that page for the person alone gives way first, and the
   * step waits until it has, so a bot sees and acts on the page itself.
   */
  readonly driving?: (tab: DesktopTab) => Effect.Effect<void>;
  /**
   * What a tab of its own waits for before its first page: protected video
   * set up (protectedMedia.ts). Left out, it waits for nothing.
   */
  readonly pagesReady?: Effect.Effect<void>;
  /**
   * The room the window of `ref` has for its page, or the window a tab not in one yet would open
   * in: a page that comes back lays out in it, and so where it was scrolled to is the same place.
   */
  readonly pageSize?: (ref: BrowserTabRef) => PageSize | null;
  /** Told of each tab's page before it loads anything. */
  readonly pageComing?: (page: TabPage) => void;
  /** Whether the window a tab's page opens now may open (pagePopups.ts). Left out, any may. */
  readonly mayOpen?: (page: TabPage, asked: HandlerDetails, who: WindowAsked) => boolean;
  /** Whether the person goes on to the site at `url` with no secure connection. Left out, to none. */
  readonly unsecured?: (page: TabPage, url: string) => boolean;
  /** What a tab's page keeps across its sleep. Left out, no open tab is put to sleep. */
  readonly pageSleep?: Omit<PageSleep, "prepare">;
}): Effect.Effect<DesktopBrowser, BrowserHostError, Scope.Scope> =>
  Effect.gen(function* () {
    const hostScope = yield* Effect.scope;
    /** The partition's session, made ready for pages. */
    const prepareSession = (session: Session, isPrivate: boolean) => {
      browserSessions.add(session);
      serveLeaving(session);
      options.permissions.prepare(session, isPrivate);
      options.sessionReady?.(session);
    };
    const shared = electronSession.fromPartition(BROWSER_PARTITION);
    prepareSession(shared, false);

    // The window tabs no other window shows live in. It stays shown, as a
    // single see-through pixel out of sight that takes no input: a page
    // whose renderer begins while its window is hidden never paints, though
    // it is watched (verified on Linux, Electron 44), as a new tab's page and
    // one a navigation moves to another site do. A tab in it paints while it
    // is watched or driven. Where it could not be out of sight (`onScreen`),
    // it stays hidden, and keeps the tabs only while no window is on screen.
    const shelf = yield* Effect.acquireRelease(
      Effect.sync(() => {
        const window = new BaseWindow({
          show: false,
          x: -32_000,
          y: -32_000,
          width: 1,
          height: 1,
          frame: false,
          transparent: true,
          hasShadow: false,
          resizable: false,
          movable: false,
          minimizable: false,
          maximizable: false,
          fullscreenable: false,
          focusable: false,
          skipTaskbar: true,
          hiddenInMissionControl: true,
        });
        window.excludedFromShownWindowsMenu = true;
        window.setIgnoreMouseEvents(true);
        if (options.onScreen === undefined) window.showInactive();
        return window;
      }),
      (window) => Effect.sync(() => window.destroy()),
    );
    const signIns: SignIns = yield* makeSignIns(shared, shelf);
    /** This run of the browser (`browserRun`): a session cookie missing after a restart was lost to it. */
    const browserRun = randomId();
    /**
     * The shared sign-ins' store's name (`cookieStore`), kept in a file in the
     * partition's own folder, so a partition removed takes its name along:
     * minted when the file is missing, and again before the store is emptied.
     * Left out of the hello when it cannot be kept: the server then takes the
     * host as new, and removes nothing it lacks from the others.
     */
    const storeFile =
      shared.storagePath === null ? null : NodePath.join(shared.storagePath, "j3-cookie-store");
    const mintStore = (file: string) =>
      Effect.try({
        try: () => {
          const minted = randomId();
          NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
          NodeFS.writeFileSync(file, minted);
          return minted;
        },
        catch: (cause) => failed("page", `The sign-ins' store was not named: ${String(cause)}`),
      });
    const unnamed = (error: BrowserHostError) =>
      Effect.as(Effect.logWarning("The sign-ins' store has no name", error), undefined);
    let cookieStore: string | undefined =
      storeFile === null
        ? undefined
        : yield* Effect.try({
            try: () => NodeFS.readFileSync(storeFile, "utf8").trim(),
            catch: (cause) => failed("page", String(cause)),
          }).pipe(
            Effect.filterOrFail(
              (kept) => kept.length >= 16 && kept.length <= 200,
              () => failed("page", "The sign-ins' store's name is damaged."),
            ),
            Effect.catch(() => mintStore(storeFile)),
            Effect.catch(unnamed),
          );

    /** The icons of the shared tabs' sites; a private partition keeps its own, and forgets them with it. */
    const sharedIcons = makeSiteIcons();
    const privateIcons = new WeakMap<Session, SiteIcons>();
    const iconFetch = yield* makeIconFetch(options.iconNetwork ?? "public");
    const iconsOf = (session: Session) => {
      if (session === shared) return sharedIcons;
      const kept = privateIcons.get(session);
      if (kept !== undefined) return kept;
      const made = makeSiteIcons();
      privateIcons.set(session, made);
      return made;
    };

    const toServer = yield* PubSub.unbounded<BrowserHostEvent>();
    const toApp = yield* PubSub.unbounded<LocalBrowserEvent>();
    const entries = new Map<BrowserTabRef, Entry>();
    /** The shared tabs with no page: a tab is here or in `entries`, never in both. */
    const sleeping = new Map<BrowserTabRef, Asleep>();
    /** The tab each pop-up on its way opened from, until its first page comes. */
    const comingFrom = new Map<BrowserTabRef, BrowserTabRef>();
    /** What is kept of the shared tab `ref`, whether it is awake or sleeps. */
    const shownOf = (ref: BrowserTabRef) => entries.get(ref) ?? sleeping.get(ref);
    /** Whether `ref` is some tab's, open or on its way. */
    const taken = (ref: BrowserTabRef) => entries.has(ref) || opening.has(ref) || sleeping.has(ref);
    /** The sign-ins the page of `ref` asks for, one on its way back included. */
    const signInOf = (ref: BrowserTabRef) =>
      entries.get(ref)?.signIn ?? sleeping.get(ref)?.coming?.signIn ?? null;
    /** The window each tab's view is in. A view never leaves a window: out of one it stops painting. */
    const homes = new Map<WebContentsView, BaseWindow>();
    /**
     * The windows that have closed. A window is destroyed only after its
     * `closed`, and as the app quits it closes every window in one go, the
     * shelf among them: a view moved into a closed window in between, as the
     * browser's window puts its tabs aside, blocks the main process for good
     * (verified on Linux, Electron 44, under `xvfb-run`).
     */
    const closed = new WeakSet<BaseWindow>();
    const followed = new WeakSet<BaseWindow>();
    const open = (window: BaseWindow) => !window.isDestroyed() && !closed.has(window);
    /**
     * Whether a hidden tab's page paints: always where the shelf is shown,
     * and on Wayland only while a window of the app other than `leaving` is
     * on the person's screen to keep it in.
     */
    const paints = (leaving?: BaseWindow) =>
      options.onScreen === undefined ||
      options.onScreen().some((window) => window !== leaving && !window.isDestroyed());
    const moveTo = (view: WebContentsView, window: BaseWindow) => {
      const was = homes.get(view);
      // A window that closed takes no view: the view stays, hidden, where it was, and goes with it.
      if (was === window || !open(window)) return;
      if (!followed.has(window)) {
        followed.add(window);
        window.once("closed", () => closed.add(window));
      }
      if (was !== undefined && open(was)) was.contentView.removeChildView(view);
      window.contentView.addChildView(view);
      homes.set(view, window);
    };
    /** Where a tab no window shows waits: a window on screen other than `leaving`, else the shelf. */
    const aside = (leaving?: BaseWindow) =>
      options.onScreen?.().find((window) => window !== leaving && open(window)) ?? shelf;
    /**
     * Moves `view` aside, hidden, at a size of its own, so its page keeps a viewport: set before
     * it goes to its window, as a hidden page hears of no size after (verified on Linux,
     * Electron 44).
     */
    const park = (view: WebContentsView, leaving?: BaseWindow, size: PageSize = SHELF_SIZE) => {
      view.setVisible(false);
      view.setBounds({ x: 0, y: 0, ...size });
      moveTo(view, aside(leaving));
    };
    /** The drivers of the tabs the server knows of. */
    const drivers = new Map<BrowserTabRef, DesktopTab["driver"]>();
    const downloads = new Map<BrowserDownloadId, string>();
    /** The tabs the server opens that are not ready yet. */
    const opening = new Map<BrowserTabRef, Deferred.Deferred<void>>();

    const tell = (event: BrowserHostEvent) => PubSub.publish(toServer, event);
    /** The tab the person here has in front of them, as the server was told, and whether hidden tabs paint. */
    let focused: BrowserTabRef | null = null;
    let paintsNow = paints();
    /** Tells the server once hidden tabs start or stop painting: it places a bot's new tab by it. */
    const tellPaints = (leaving?: BaseWindow) => {
      const now = paints(leaving);
      if (now === paintsNow) return;
      paintsNow = now;
      run(tell({ type: "tab.focused", tab: now ? focused : null, paints: now }));
    };
    const tellApp = (event: LocalBrowserEvent) => PubSub.publish(toApp, event);
    // For Electron's callbacks, which run outside any fiber.
    const runFork = Effect.runForkWith(yield* Effect.context<never>());
    const run = <A, E>(effect: Effect.Effect<A, E>) => runFork(Effect.ignore(effect));
    /** The drawing's script, read once a page first draws a bot: none if the app carries none. */
    const drawingScript = yield* Effect.cached(
      Effect.try({
        try: () => NodeFS.readFileSync(options.drawing, "utf8"),
        catch: (cause) => failed("page", String(cause)),
      }).pipe(
        Effect.catch((error) =>
          Effect.as(Effect.logWarning("The bots' pointers are not drawn in pages", error), null),
        ),
      ),
    );

    // -----------------------------------------------------------------------
    // Sign-ins: what the sites change is sent, what the server writes is not.

    const ledger = yield* makeCookieLedger({
      read: signIns.readCookies,
      write: signIns.writeCookies,
    });
    let gathering: Fiber.Fiber<void, BrowserHostError> | undefined;
    const sendCookieChanges = Effect.gen(function* () {
      yield* Effect.sleep(COOKIE_BATCH_MS);
      gathering = undefined;
      const changes = yield* ledger.look;
      if (changes.set.length > 0 || changes.removed.length > 0) {
        yield* tell({ type: "cookies.changed", changes });
      }
    });
    // The event only says to look: Electron's cookie loses a partition's key.
    shared.cookies.on("changed", () => {
      gathering ??= runFork(sendCookieChanges);
    });

    /** How many times what tabs kept was forgotten: what was read before is then of no use. */
    let forgotten = 0;
    /** Forgets what the pages of the origins `cleared` kept, and wait to have back (`PageKept`). */
    const forgetKept = (cleared: (origin: string) => boolean) => {
      forgotten += 1;
      for (const { kept } of [...entries.values(), ...sleeping.values()])
        for (const origin of kept.keys()) if (cleared(origin)) kept.delete(origin);
    };

    /**
     * A device's sign-ins, emptied once the server no longer takes it: marked
     * first in a file of its own, so an emptying that failed or was cut short
     * is done again as the browser next starts, before anything is linked.
     */
    const forgetFile = NodePath.join(app.getPath("userData"), "j3-forget-sign-ins");
    const forgetSignIns = ledger.forget(
      Effect.gen(function* () {
        yield* Effect.try({
          try: () => NodeFS.writeFileSync(forgetFile, ""),
          catch: (cause) => failed("page", String(cause)),
        }).pipe(
          Effect.catch((error) =>
            Effect.logWarning("The sign-ins' emptying is not kept to do again", error),
          ),
        );
        // Named anew before it is emptied, so no hello names an emptied store by its old
        // name: a host stopped in between only seems new. With no new name, no name at all.
        cookieStore = undefined;
        if (storeFile !== null) {
          cookieStore = yield* mintStore(storeFile).pipe(
            Effect.catch((error) =>
              Effect.try({
                try: () => NodeFS.rmSync(storeFile, { force: true }),
                catch: (cause) => failed("page", String(cause)),
              }).pipe(
                Effect.catch((kept) =>
                  Effect.logError("The sign-ins' store keeps its old name", kept),
                ),
                Effect.andThen(unnamed(error)),
              ),
            ),
          );
        }
        forgetKept(() => true);
        yield* Effect.ensuring(
          Effect.tryPromise({
            try: () => shared.clearData(),
            catch: (cause) => failed("page", `The sign-ins were not cleared: ${String(cause)}`),
          }),
          // Again, for a tab that slept meanwhile.
          Effect.sync(() => forgetKept(() => true)),
        );
        yield* Effect.try({
          try: () => NodeFS.rmSync(forgetFile, { force: true }),
          catch: (cause) => failed("page", String(cause)),
        }).pipe(
          Effect.catch((error) =>
            Effect.logWarning("The sign-ins' emptying stays marked to do again", error),
          ),
        );
      }),
    );
    if (NodeFS.existsSync(forgetFile)) {
      yield* forgetSignIns.pipe(
        Effect.catch((error) =>
          Effect.logError("The sign-ins of a device the server no longer takes stay", error),
        ),
      );
    }

    const originOf = (url: string) => {
      const parsed = URL.parse(url);
      return parsed !== null && (parsed.protocol === "https:" || parsed.protocol === "http:")
        ? parsed.origin
        : null;
    };
    const tellStorage = (origins: ReadonlyArray<string | null>) => {
      const named = [...new Set(origins.filter((origin) => origin !== null))];
      return named.length === 0 ? Effect.void : tell({ type: "storage.changed", origins: named });
    };
    /**
     * The origins `contents`' frames show now, by each frame's own origin: one
     * on `about:blank` or `srcdoc` has its maker's.
     */
    const showing = (contents: WebContents) =>
      framesOf(contents).map((frame) => originOf(frame.origin));
    /** Whether a frame of a shared tab shows `origin`: a page of it may hold its databases open. */
    const sharedShows = (origin: string) =>
      [...entries.values()].some(
        (entry) => !entry.tab.private && showing(entry.tab.contents).includes(origin),
      );
    /**
     * The origins of every frame of a shared tab, now and since they were
     * last offered: a sign-in may be kept by an embedded one's.
     */
    const framesOrigins = (entry: Entry) => {
      const origins = [...showing(entry.tab.contents), ...entry.visited];
      entry.visited.clear();
      return origins;
    };
    const sharedOrigins = () =>
      [...entries.values()].filter((entry) => !entry.tab.private).flatMap(framesOrigins);
    yield* Effect.forkScoped(
      Effect.forever(
        Effect.andThen(
          Effect.sleep(STORAGE_EVERY_MS),
          Effect.suspend(() => tellStorage(sharedOrigins())),
        ),
      ),
    );

    // -----------------------------------------------------------------------
    // Downloads: a bot's is kept for the server, the person's goes to them.

    const entryOf = (contents: WebContents) =>
      [...entries.values()].find((entry) => entry.tab.contents === contents);
    /** The tab of each page a wake went on, whose load may have been a download. */
    const wokenOn = new WeakMap<WebContents, Entry>();
    const downloadsIn = (source: WebContents | null) =>
      source === null ? undefined : (entryOf(source) ?? wokenOn.get(source));

    /**
     * The person's download, in `session`, from `source`: none for one Retry
     * or a resume after a restart began, which no page did.
     */
    const personDownload = (
      item: DownloadItem,
      session: Session,
      source: WebContents | null,
      privately: boolean,
    ) => {
      const ref = downloadsIn(source)?.tab.ref ?? null;
      // The page the tab shows, not the blank one it goes from as it wakes.
      const page = ref === null ? source : (entries.get(ref)?.tab.contents ?? null);
      const asleep = ref === null ? undefined : sleeping.get(ref);
      options.downloads.person(item, {
        tab: ref,
        private: privately,
        session,
        page: asleep?.url ?? (page === null || page.isDestroyed() ? "" : page.getURL()),
      });
    };
    // Electron's types promise a page, which a download no page began has not.
    const onDownload = (_event: Electron.Event, item: DownloadItem, source: WebContents | null) => {
      const entry = downloadsIn(source);
      if (entry === undefined || !entry.reported || entry.tab.private || !entry.tab.botLed()) {
        personDownload(item, shared, source, entry?.tab.private ?? false);
        return;
      }
      options.downloads.bot(item, entry.tab.ref);
      const download = mintDownload();
      // The server decides now whose it is, so a bot that acts on the tab later never takes it.
      run(tell({ type: "download.started", tab: entry.tab.ref, download }));
      const name = savedName(item.getFilename());
      const folder = NodePath.join(options.scratch, "downloads", download);
      NodeFS.mkdirSync(folder, { recursive: true });
      const file = NodePath.join(folder, name);
      item.setSavePath(file);
      const letGo = Effect.sync(() => NodeFS.rmSync(folder, { recursive: true, force: true }));
      /** A file too large for the server is the person's: moved to their downloads, or copied where a move cannot cross disks. */
      const handOver = (target: string) =>
        Effect.try({
          try: () => NodeFS.renameSync(file, target),
          catch: fileFailure,
        }).pipe(
          Effect.catchIf(
            (failure) => failure.code === "EXDEV",
            () =>
              // Off the main thread: a large file would hold every window and the link meanwhile.
              Effect.tryPromise({
                try: () => NodeFS.promises.copyFile(file, target, NodeFS.constants.COPYFILE_EXCL),
                catch: fileFailure,
              }).pipe(
                // A copy cut short leaves no part of the file behind; one refused as taken leaves that file be.
                Effect.tapError((failure) =>
                  failure.code === "EEXIST"
                    ? Effect.void
                    : Effect.promise(() =>
                        NodeFS.promises.rm(target, { force: true }).catch(() => undefined),
                      ),
                ),
              ),
          ),
          Effect.andThen(Effect.sync(() => options.downloads.handedOver(item, target))),
          Effect.tapError((cause) =>
            Effect.andThen(
              Effect.logWarning("A bot's download could not be kept", cause),
              Effect.sync(() => options.downloads.handedOver(item, null)),
            ),
          ),
          Effect.ensuring(letGo),
        );
      const finished = Effect.fn("DesktopBrowser.botDownloadFinished")(function* () {
        const size = NodeFS.statSync(file).size;
        if (size <= MAX_ATTACHMENT_SIZE) downloads.set(download, folder);
        // One too large is told too, by its size, for the server to tell the bot it is not kept.
        yield* tell({ type: "download.finished", tab: entry.tab.ref, download, name, size });
        if (size <= MAX_ATTACHMENT_SIZE) return;
        const mine = options.downloads.folder();
        yield* handOver(
          NodePath.join(
            mine,
            freeName(name, (candidate) => NodeFS.existsSync(NodePath.join(mine, candidate))),
          ),
        );
      });
      /** It left no file to take: stopped before its end, cut short, or not kept here. */
      const leftNoFile = (outcome: "cancelled" | "failed") =>
        Effect.andThen(
          tell({
            type: "download.finished",
            tab: entry.tab.ref,
            download,
            name,
            size: item.getReceivedBytes(),
            outcome,
          }),
          letGo,
        );
      item.once("done", (_done, state) => {
        // Nothing thrown in Electron's listener: an error there would take the app down.
        run(
          state === "completed"
            ? Effect.suspend(finished).pipe(
                Effect.catchDefect((cause) =>
                  Effect.andThen(
                    Effect.logWarning("A bot's download could not be kept", cause),
                    leftNoFile("failed"),
                  ),
                ),
              )
            : leftNoFile(state === "cancelled" ? "cancelled" : "failed"),
        );
      });
    };
    shared.on("will-download", onDownload);

    // -----------------------------------------------------------------------
    // Tabs

    /** A new tab's view, hidden aside at `size` or its own, so its page has a viewport. */
    const viewFor = (
      session: Session,
      {
        adopted,
        size = null,
      }: {
        readonly adopted?: WebContents | undefined;
        readonly size?: PageSize | null;
      } = {},
    ) => {
      const view = new WebContentsView({
        ...(adopted === undefined ? {} : { webContents: adopted }),
        webPreferences: {
          session,
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          webviewTag: false,
        },
      });
      park(view, undefined, size ?? SHELF_SIZE);
      return view;
    };

    /** Closes `view` with its page, `contents`. */
    const closeView = (view: WebContentsView, contents: WebContents) => {
      const home = homes.get(view);
      homes.delete(view);
      if (home !== undefined && open(home)) home.contentView.removeChildView(view);
      if (!contents.isDestroyed()) contents.close();
    };
    /** Lets go of `entry`'s page and all that is kept for it. */
    const letGo = Effect.fn("DesktopBrowser.letGo")(function* (entry: Entry) {
      entry.ended = true;
      entries.delete(entry.tab.ref);
      drivers.delete(entry.tab.ref);
      if (!entry.tab.private) yield* tellStorage(framesOrigins(entry));
      yield* Scope.close(entry.scope, Exit.void);
      closeView(entry.tab.view, entry.tab.contents);
      NodeFS.rmSync(entry.files, { recursive: true, force: true });
    });

    const ended = Effect.fn("DesktopBrowser.ended")(function* (entry: Entry, crashed: boolean) {
      if (entry.ended) return;
      const { contents } = entry.tab;
      // Its pages, before they go with it: a private tab leaves nothing behind.
      const history = entry.tab.private ? null : historyOf(contents);
      const title = contents.isDestroyed() ? "" : contents.getTitle();
      yield* letGo(entry);
      // The private partition is forgotten with the last tab in it; the next private tab gets a new one.
      if (
        entry.tab.private &&
        ![...entries.values()].some((other) => other.session === entry.session)
      ) {
        if (privateSession === entry.session) privateSession = null;
        options.downloads.privateEnded();
        yield* Effect.promise(() => entry.session.clearData().catch(() => undefined));
      }
      if (entry.reported) yield* tell({ type: "tab.closed", tab: entry.tab.ref, crashed });
      yield* tellApp({ type: "closed", tab: entry.tab.ref, history, crashed, title });
    });

    /**
     * Lets go of the page of `asleep` on its way, for good or to come again: whole, though whoever
     * asked is cut short, as nothing else knows of that page any more.
     */
    const letGoComing = (asleep: Asleep) =>
      Effect.suspend(() => {
        const { coming } = asleep;
        if (coming === null) return Effect.void;
        asleep.coming = null;
        const close = Effect.sync(() => closeView(coming.view, coming.contents));
        return Effect.andThen(
          Scope.close(coming.scope, Exit.void),
          coming.page === "none"
            ? Effect.sleep(DOWNLOAD_TOLD_MS).pipe(Effect.ensuring(close), Effect.forkIn(hostScope))
            : close,
        );
      }).pipe(Effect.uninterruptible);

    /**
     * What `asleep` went to stopped coming, by the person or as it brought nothing: the tab sleeps
     * on, as it was. `cut`: the person stopped it, and the wake still runs, elsewhere than here.
     */
    const sleepsOn = Effect.fn("DesktopBrowser.sleepsOn")(function* (
      asleep: Asleep,
      error: BrowserHostError,
      cut: boolean,
    ) {
      const { waking } = asleep;
      if (waking === null) return;
      const gone = Deferred.makeUnsafe<void>();
      asleep.going = gone;
      asleep.waking = null;
      if (cut) yield* Fiber.interrupt(waking.fiber);
      yield* letGoComing(asleep);
      if (sleeping.get(asleep.ref) === asleep)
        yield* tellApp({
          type: "slept",
          tab: asleep.ref,
          cutShort: cut || waking.to === "page",
        });
      asleep.going = null;
      yield* Deferred.succeed(gone, undefined);
      yield* Deferred.fail(waking.done, error);
    }, Effect.uninterruptible);

    /** The sleeping tab `asleep` closed, or could not open again, which leaves it as one that crashed. */
    const endedAsleep = Effect.fn("DesktopBrowser.endedAsleep")(function* (
      asleep: Asleep,
      crashed: boolean,
    ) {
      if (sleeping.get(asleep.ref) !== asleep) return;
      sleeping.delete(asleep.ref);
      const { waking, ref, history, title } = asleep;
      if (waking !== null) {
        yield* Deferred.fail(waking.done, failed("no-tab"));
        // One that crashed ended by itself: this is its own fiber.
        if (!crashed) yield* Fiber.interrupt(waking.fiber);
      }
      yield* letGoComing(asleep);
      yield* tell({ type: "tab.closed", tab: ref, crashed });
      yield* tellApp({ type: "closed", tab: ref, history, crashed, title });
    }, Effect.uninterruptible);

    /** Closes the tab `ref`, awake or asleep. */
    const closeTab = (ref: BrowserTabRef) =>
      Effect.suspend(() => {
        const entry = entries.get(ref);
        if (entry !== undefined) return ended(entry, false);
        const asleep = sleeping.get(ref);
        return asleep === undefined ? Effect.void : endedAsleep(asleep, false);
      });

    /** Makes `view` the tab `ref` and tells who should hear of it. */
    const adopt: (input: {
      readonly ref: BrowserTabRef;
      readonly view: WebContentsView;
      readonly private: boolean;
      readonly reported: boolean;
      readonly adopted: boolean;
      /** Its opener sends a form to it. */
      readonly sent: boolean;
      readonly opener: BrowserTabRef | null;
      readonly background: boolean;
      /** The window of its own it was asked to open in, for a pop-up. */
      readonly popup: PopupPlace | null;
      /** A pop-up of the person's doing, not the server's. */
      readonly persons: boolean;
      /** Told the server as a tab the host opened by itself. */
      readonly announce: boolean;
      /** A bot is on it from the start. */
      readonly automated: boolean;
      /** The group of tabs the bot that opens it asked it to go in. */
      readonly group: BrowserTabGroupAsked | null;
      /** The pages it opens on, for a view of its own. */
      readonly history: TabHistory | null;
      /** For a tab that wakes: how, from the tab as it slept, which goes on as it was. */
      readonly wakes: Waking | null;
    }) => Effect.Effect<DesktopTab, BrowserHostError> = Effect.fn("DesktopBrowser.adopt")(
      function* (input) {
        const scope = yield* Scope.fork(hostScope);
        const contents = input.view.webContents;
        if (input.opener !== null) comingFrom.set(input.ref, input.opener);
        const asleep = input.wakes?.asleep ?? null;
        if (asleep !== null) {
          asleep.coming = {
            view: input.view,
            contents,
            scope,
            signIn: null,
            entry: null,
            page: "comes",
          };
          if (asleep.muted) contents.setAudioMuted(true);
        }
        const kept: PageKept = asleep?.kept ?? new Map();
        if (!input.private) options.pageSleep?.follow(contents, kept);
        let current: Entry | undefined;
        const watchSignIn = (page: TabPage) =>
          watchSiteSignIn(page, {
            changed: () => run(tellApp({ type: "offered", tab: input.ref })),
            // What the person typed, once the site took it, is offered to save as a sent login is.
            signedIn: (origin, login) => current?.logins?.signedIn(origin, login),
            mintId: () => randomId(),
          });
        /** Ends once the page waits for the person to choose the certificate its site asks for. */
        const asked = Effect.callback<void>((resume) => {
          const check = () => {
            if (options.permissions.asking(input.ref) !== null) resume(Effect.void);
          };
          contents.on("select-client-certificate", check);
          return Effect.sync(() => contents.off("select-client-certificate", check));
        });
        const tab = yield* takeTab({
          ref: input.ref,
          private: input.private,
          view: input.view,
          adopted: input.adopted,
          sent: input.sent,
          automated: input.automated,
          history: input.history,
          pagesReady: options.pagesReady ?? Effect.void,
          personsPopup: input.adopted && input.persons,
          unsecured: options.unsecured ?? (() => false),
          coming: Effect.fn("DesktopBrowser.pageComing")(function* (page) {
            options.pageComing?.(page);
            // Before its first page comes, which may open one as it loads.
            page.contents.setWindowOpenHandler((asked) => {
              // First of all, as each window is told of once.
              const who = page.windowAsked(asked);
              const own = options.pageSleep?.opens(asked.frameName);
              if (own != null) return own;
              if (
                !(pageMayGo(asked.url) || asked.url === "") ||
                options.mayOpen?.(page, asked, who) === false
              )
                return { action: "deny" };
              page.windowOpens();
              return {
                action: "allow",
                outlivesOpener: true,
                // The pop-up keeps `window.opener`: Electron's own new page is adopted into a view.
                createWindow: (created) => {
                  const popup = viewFor(page.contents.session, {
                    adopted: adoptable(created),
                  });
                  // Their own doing, or that of a page they are looking at, whose site they
                  // always let open windows. What a bot leads waits behind.
                  const forPerson =
                    page.personLed() ||
                    (!page.automated() &&
                      !page.botLed() &&
                      input.view.getVisible() &&
                      inSight(input.view));
                  // Nor does a tab for later (Ctrl+click, a middle click) come in front.
                  const background = asked.disposition === "background-tab" || !forPerson;
                  run(
                    adopt({
                      ref: mintRef(),
                      view: popup,
                      private: page.private,
                      reported: input.reported,
                      adopted: true,
                      sent: asked.postBody != null,
                      opener: page.ref,
                      background,
                      // A window of its own would come in front.
                      popup: background ? null : popupPlace(asked),
                      persons: page.personVisits(),
                      announce: true,
                      // The bots on its opener are on it too, as the server lists them.
                      automated: page.automated(),
                      // It takes its opener's group, in the strip.
                      group: null,
                      history: null,
                      wakes: null,
                    }),
                  );
                  return popup.webContents;
                },
              };
            });
            // A window draws the tab as it wakes, so its first page can ask for a sign-in; no
            // window draws a tab that opens until its first page came.
            const coming = asleep?.coming ?? null;
            if (coming !== null) coming.signIn = yield* watchSignIn(page);
          }),
          events: {
            personInput: () => {
              if (current === undefined) return;
              run(current.viewer.personUsed);
              if (current.reported) run(tell({ type: "person.input", tab: input.ref }));
            },
            protectedVideo: () => run(tellApp({ type: "offered", tab: input.ref })),
            dialogs: () => run(tellApp({ type: "asked", tab: input.ref })),
            clearedSite: (origin) => {
              if (!input.private) forgetKept((each) => each === origin);
            },
          },
          mintId: () => randomId(),
        }).pipe(
          // One that wakes shows as it slept until its page comes; any other opens with it, or
          // before it where its site asks for a certificate first and no tab it opened from can ask.
          Effect.tap((tab) =>
            asleep !== null
              ? Effect.void
              : Effect.forkIn(tab.toFirst({}), scope).pipe(
                  Effect.flatMap((first) => {
                    const came = Fiber.join(first);
                    return input.opener === null ? Effect.raceFirst(came, asked) : came;
                  }),
                  Effect.andThen(
                    Effect.suspend(() =>
                      contents.isDestroyed() || contents.isCrashed()
                        ? Effect.fail(failed("page", "The tab's page crashed as it opened."))
                        : Effect.void,
                    ),
                  ),
                ),
          ),
          Scope.provide(scope),
          Effect.onError(() =>
            Effect.andThen(
              Scope.close(scope, Exit.void),
              Effect.sync(() => {
                comingFrom.delete(input.ref);
                if (!contents.isDestroyed()) contents.close();
              }),
            ),
          ),
        );
        const files = NodePath.join(options.scratch, "files", randomId(8));
        const entry: Entry = {
          tab,
          session: contents.session,
          scope,
          reported: input.reported,
          files,
          sent: new Set(),
          visited: new Set(),
          drawing: yield* makeTabDrawing(contents, drawingScript, scope, options.pointerVerbs),
          icon: asleep?.icon ?? null,
          group: asleep?.group ?? null,
          viewer: makeViewerArea({
            emulate: tab.driver.emulate,
            fork: (quiet) => run(Effect.forkIn(quiet, scope)),
          }),
          restoredFor: asleep?.restoredFor ?? null,
          heardBy: asleep?.heardBy ?? null,
          helpWaits: asleep?.helpWaits ?? false,
          logins:
            input.private || !input.reported
              ? null
              : yield* watchLogins(contents, {
                  personLatest: tab.personLatest,
                  changed: () => run(tellApp({ type: "offered", tab: tab.ref })),
                  mintId: () => randomId(),
                }).pipe(Scope.provide(scope)),
          forms:
            input.private || !input.reported
              ? null
              : yield* watchForms(contents, {
                  personLatest: tab.personLatest,
                  changed: () => run(tellApp({ type: "offered", tab: tab.ref })),
                  field: (asked) => run(tellApp({ type: "formField", tab: tab.ref, asked })),
                  confirmCard: (label) => options.confirmCard(tab.ref, label),
                  mintId: () => randomId(),
                }).pipe(Scope.provide(scope)),
          signIn: asleep?.coming?.signIn ?? (yield* watchSignIn(tab).pipe(Scope.provide(scope))),
          kept,
          ended: false,
        };
        current = entry;
        let visits = false;
        // On its blank page until here, so what follows the tab hears its page from the start.
        if (input.wakes !== null && asleep !== null && asleep.coming !== null) {
          const { to, through } = input.wakes;
          const { coming } = asleep;
          coming.entry = entry;
          wokenOn.set(contents, entry);
          yield* Effect.ignore(entry.viewer.asked(asleep.area));
          // Its page comes for whoever needs it; anywhere else is the person's or a bot's doing.
          if (to !== "page" && through === null) tab.personUsed();
          coming.page = (yield* tab.toFirst({
            ...(typeof to === "object" && "url" in to ? { url: to.url, bare: to.bare } : {}),
            ...(through === null
              ? {}
              : through === "server"
                ? { forServer: true }
                : { through: through(tab) }),
          }))
            ? "came"
            : "none";
          if (coming.page === "none")
            return yield* failed("page", "Nothing came from the tab's address.");
          visits = typeof to === "object" && ("url" in to || to.entry !== asleep.pages?.index);
          if (visits) entry.icon = sharedIcons.known(contents.getURL());
        }
        let botCame = false;
        if (asleep !== null) {
          // What changed while its page was on its way.
          botCame = asleep.automated && !tab.automated();
          if (tab.automated() !== asleep.automated) yield* tab.automation(asleep.automated);
          if (contents.isAudioMuted() !== asleep.muted) contents.setAudioMuted(asleep.muted);
          entry.group = asleep.group;
          entry.restoredFor = asleep.restoredFor;
          entry.heardBy = asleep.heardBy;
          entry.helpWaits = asleep.helpWaits;
          sleeping.delete(tab.ref);
        }
        entries.set(tab.ref, entry);
        comingFrom.delete(tab.ref);
        if (entry.reported) drivers.set(tab.ref, tab.driver);
        // From here on it may close at any time, before it is told as opened too.
        contents.on("render-process-gone", () => run(ended(entry, true)));
        contents.once("destroyed", () => run(ended(entry, false)));
        // A page that loaded with what a bot may not have loads again without it.
        if (botCame) yield* options.permissions.automation(tab, true);

        // What the page does by itself, once its opening is told.
        let last = yield* tab.driver.state;
        if (entry.ended) return yield* failed("no-tab");
        const changed = Effect.fn("DesktopBrowser.changed")(function* (page: BrowserPageState) {
          if (samePage(page, last)) return;
          last = page;
          if (entry.reported) yield* tell({ type: "tab.changed", page });
          yield* tellApp({ type: "changed", tab, page });
        });
        if (input.announce && entry.reported) {
          yield* tell({
            type: "tab.opened",
            page: last,
            opener: input.opener,
            private: tab.private,
          });
        }
        // The server had it all along: only what its page shows now is news.
        if (asleep !== null) {
          yield* tell({
            type: "tab.changed",
            page: last,
            ...(visits ? { icon: entry.icon } : {}),
          });
          run(entry.drawing.onTab(present.find((each) => each.tab === tab.ref) ?? null));
        }
        // One that closed meanwhile is told as closed alone.
        if (entry.ended) return yield* failed("no-tab");
        yield* tellApp({
          type: "opened",
          tab,
          opener: input.opener,
          background: input.background,
          popup: input.popup,
          group: input.group,
          visits,
        });
        yield* tab.driver.changes.pipe(Stream.runForEach(changed), Effect.forkIn(scope));
        followIcon({
          contents,
          icons: iconsOf(entry.session),
          // One that woke where it slept keeps the icon it slept with, until its page names another.
          from: { icon: entry.icon, url: visits ? contents.getURL() : (asleep?.url ?? "") },
          through: iconFetch,
          changed: (icon) => {
            entry.icon = icon;
            run(
              Effect.andThen(
                entry.reported ? tell({ type: "tab.changed", page: last, icon }) : Effect.void,
                tellApp({ type: "changed", tab, page: last }),
              ),
            );
          },
          run: (look) => run(Effect.forkIn(look, scope)),
        });
        contents.on("page-title-updated", () => run(Effect.flatMap(tab.driver.state, changed)));
        contents.on("did-start-navigation", (details) => {
          // The page it leaves, with its frames, before they go.
          if (details.isMainFrame && !details.isSameDocument && !tab.private) {
            const going = originOf(details.url);
            const leaving = framesOrigins(entry).filter((origin) => origin !== going);
            if (leaving.length > 0) run(tellStorage(leaving));
          }
        });
        // A new document has a new world, with no pointer drawn in it.
        contents.on("did-navigate", () => run(entry.drawing.navigated));
        contents.on("did-frame-navigate", (_event, url) => {
          const origin = originOf(url);
          if (!tab.private && origin !== null) entry.visited.add(origin);
        });

        return tab;
      },
    );

    /**
     * The partition every private tab shares while one is open: a new one,
     * with a name never used before, once the last private tab is gone.
     */
    let privateSession: Session | null = null;
    const privateTabsSession = () => {
      if (privateSession !== null) return privateSession;
      const session = electronSession.fromPartition(`${PRIVATE_PARTITION_PREFIX}${randomId()}`);
      prepareSession(session, true);
      session.on("will-download", (_event, item, source: WebContents | null) =>
        personDownload(item, session, source, true),
      );
      privateSession = session;
      return session;
    };

    const openTab = (input: {
      readonly ref: BrowserTabRef;
      readonly private: boolean;
      readonly reported: boolean;
      readonly background: boolean;
      readonly announce: boolean;
      readonly automated: boolean;
      readonly group: BrowserTabGroupAsked | null;
      readonly history: TabHistory | null;
      readonly wakes?: Waking;
    }) =>
      adopt({
        wakes: null,
        ...input,
        view: viewFor(input.private ? privateTabsSession() : shared, {
          // A tab that goes nowhere yet takes its size as it shows.
          size:
            input.history === null
              ? null
              : (options.pageSize?.(input.ref) ?? input.wakes?.asleep.size ?? null),
        }),
        opener: null,
        popup: null,
        persons: false,
        adopted: false,
        sent: false,
      });

    // -----------------------------------------------------------------------
    // Tabs that sleep: with no page, which opens again under the tab's ref once it is used.

    /** Who is on the tabs, as the app last said, for a page that comes back. */
    let present: BrowserPresence = [];
    let pageless = PAGELESS_IDS_FROM;

    /** A sleeping tab's page as the server is told it: as it was. */
    const pageAsleep = ({ ref, url, title }: Asleep): BrowserPageState => ({
      tab: ref,
      url: withoutDataPayload(url),
      // Chromium names a page with no title of its own by its address.
      title: url.startsWith("data:") ? withoutDataPayload(title) : title,
      loading: false,
      loadError: null,
      dialog: null,
    });

    const wake = (
      ref: BrowserTabRef,
      to: WakesTo = "page",
      through: Waking["through"] = null,
    ): Effect.Effect<boolean, BrowserHostError> =>
      Effect.suspend(() => {
        const asleep = sleeping.get(ref);
        if (asleep === undefined) return Effect.succeed(false);
        const before = asleep.waking;
        // One wake opens it for everyone who asks meanwhile.
        if (before !== null && (to === "page" || asleep.coming?.page === "came")) {
          const came = Effect.as(Deferred.await(before.done), to === "page");
          // Nothing came of where someone took it: whoever needs its page still has it come.
          return to !== "page" || before.to === "page"
            ? came
            : Effect.catch(came, (error) =>
                sleeping.get(ref) === asleep ? wake(ref, "page", through) : Effect.fail(error),
              );
        }
        const done = before?.done ?? Deferred.makeUnsafe<void, BrowserHostError>();
        const { pages } = asleep;
        const coming = Effect.suspend(() =>
          asleep.going === null ? Effect.void : Deferred.await(asleep.going),
        ).pipe(
          // The page someone goes on from, still on its way, is waited for no more.
          Effect.andThen(before === null ? Effect.void : Fiber.interrupt(before.fiber)),
          Effect.andThen(letGoComing(asleep)),
          Effect.andThen(
            Effect.suspend(() =>
              openTab({
                ref,
                private: false,
                reported: true,
                background: true,
                announce: false,
                automated: asleep.automated,
                group: null,
                history:
                  pages !== null && typeof to === "object" && "entry" in to
                    ? { pages: pages.pages, index: to.entry }
                    : pages,
                wakes: { asleep, to, through },
              }),
            ),
          ),
          Effect.matchEffect({
            onSuccess: () => Deferred.succeed(done, undefined),
            onFailure: (error) =>
              asleep.coming?.page === "none"
                ? sleepsOn(asleep, error, false)
                : Effect.andThen(Deferred.fail(done, error), endedAsleep(asleep, true)),
          }),
          Effect.asVoid,
        );
        asleep.waking = { to, done, fiber: runFork(coming) };
        // The windows show where it goes.
        if (to !== "page") run(tellApp({ type: "offered", tab: ref }));
        return Effect.as(Deferred.await(done), true);
      });

    /** Lets go of the page of `entry`, whose tab sleeps from now on, if `may` says so at the last moment. */
    const fallAsleep = Effect.fn("DesktopBrowser.fallAsleep")(function* (
      entry: Entry,
      kept: PageKept,
      may: () => boolean,
    ) {
      const { tab } = entry;
      const { ref } = tab;
      if (entry.ended) return false;
      // `may` is asked last, with nothing between it and the page's end.
      const pages = may() ? everyPageOf(tab.contents) : null;
      if (pages === null) return false;
      const gone = Deferred.makeUnsafe<void>();
      const { width, height } = tab.view.getBounds();
      const asleep: Asleep = {
        size: { width, height },
        area: null,
        ref,
        url: tab.contents.getURL(),
        title: tab.contents.getTitle(),
        history: historyOf(tab.contents),
        pages,
        icon: entry.icon,
        pageId: tab.contents.id,
        automated: tab.automated(),
        muted: tab.contents.isAudioMuted(),
        group: entry.group,
        restoredFor: entry.restoredFor,
        heardBy: entry.heardBy,
        helpWaits: entry.helpWaits,
        kept,
        going: gone,
        waking: null,
        coming: null,
      };
      sleeping.set(ref, asleep);
      yield* Effect.ensuring(
        letGo(entry),
        // Told before a wake that waits for it opens the tab again.
        Effect.gen(function* () {
          yield* tellApp({ type: "slept", tab: ref, cutShort: false });
          asleep.going = null;
          yield* Deferred.succeed(gone, undefined);
        }),
      );
      return true;
    }, Effect.uninterruptible);

    const sleep = Effect.fn("DesktopBrowser.sleep")(function* (
      ref: BrowserTabRef,
      may: () => boolean,
    ) {
      const { pageSleep } = options;
      const entry = entries.get(ref);
      if (pageSleep === undefined || entry === undefined || !entry.reported) return false;
      const { tab } = entry;
      if (yield* pageSleep.floats(tab.contents)) return false;
      if (yield* tab.dialogs.holdsWork) return false;
      // It was asked by a navigation, which ends after its answer: until then the page loads.
      yield* Effect.timeoutOption(loaded(tab.contents), ASKED_MS);
      const before = forgotten;
      // Read once it was asked: a page may save there as it is.
      const kept = yield* pageSleep.read(tab.contents);
      if (Option.isNone(kept)) return false;
      // Not with what was read before its site was cleared.
      return yield* fallAsleep(entry, kept.value, () => forgotten === before && may());
    });

    /**
     * Wakes `ref` for a step of the server's, which waits a while for the page to load, as it
     * would find it loaded had the tab not slept.
     */
    const wakeForServer = (ref: BrowserTabRef) =>
      sleeping.has(ref)
        ? wake(ref, "page", "server").pipe(
            Effect.timeoutOrElse({
              duration: WOKEN_PAGE_MS,
              orElse: () => Effect.fail(failed("timeout", "The tab's page did not come yet.")),
            }),
            Effect.andThen(() => {
              const tab = entries.get(ref)?.tab;
              if (tab === undefined) return Effect.void;
              // A page that asks something as it loads goes on only once it is answered.
              const asks = tab.driver.changes.pipe(
                Stream.filter(({ dialog }) => dialog !== null),
                Stream.runHead,
              );
              return Effect.raceFirst(loaded(tab.contents), asks).pipe(
                Effect.timeoutOption(WOKEN_LOAD_MS),
                Effect.asVoid,
              );
            }),
          )
        : Effect.void;

    /**
     * Takes `asleep` where a bot, or a viewer elsewhere, sends it, as it wakes. The driver itself
     * goes there, so what is answered, and when, is what a tab that never slept answers; `awake`
     * does it on one that woke meanwhile. The page it slept on is the one a tab shows that went
     * nowhere.
     */
    const navigateAsleep = Effect.fn("DesktopBrowser.navigateAsleep")(function* (
      asleep: Asleep,
      { to, readiness, timeoutMs }: Parameters<PageHost["navigate"]>[0],
      awake: Effect.Effect<BrowserPageState, BrowserHostError>,
    ) {
      const { ref, pages } = asleep;
      const wakesTo = (): WakesTo | null => {
        switch (to.kind) {
          case "url":
            return { url: addressOf(to.url) ?? to.url };
          case "back":
            return entryBeside(asleep, -1);
          case "forward":
            return entryBeside(asleep, 1);
          case "reload":
            return pages === null ? null : { entry: pages.index };
        }
      };
      const wakes = wakesTo();
      if (wakes === null) return pageAsleep(asleep);
      const within = timeoutMs ?? DEFAULT_BROWSER_TIMEOUT_MS;
      const until = (yield* Clock.currentTimeMillis) + within;
      /** What the driver answered: nothing once its page was let go, for another or with its tab. */
      const answered = Deferred.makeUnsafe<BrowserPageState | null, BrowserHostError>();
      let drives = false;
      const goes = Effect.fn("DesktopBrowser.driveAsleep")(function* (tab: DesktopTab) {
        drives = true;
        const left = Math.max(1, until - (yield* Clock.currentTimeMillis));
        // The page it goes to in its own pages is the one behind its blank page.
        const step = to.kind === "url" ? to : ({ kind: "back" } as const);
        return yield* tab.painting(tab.driver.navigate(step, { readiness, timeoutMs: left }));
      });
      const drive = (tab: DesktopTab) =>
        goes(tab).pipe(
          Effect.onExit((exit) =>
            Deferred.done(
              answered,
              Exit.isFailure(exit) && Cause.hasInterrupts(exit.cause) ? Exit.succeed(null) : exit,
            ),
          ),
          Effect.ignore,
        );
      /**
       * The time is up. The driver says so itself, once it began; with its page let go for another
       * still on its way, the tab is told as it is.
       */
      const late = Effect.sleep(within).pipe(
        Effect.andThen(() =>
          drives
            ? Deferred.await(answered)
            : Effect.fail(failed("timeout", `The tab's page did not come in ${within} ms.`)),
        ),
        Effect.andThen((page) => (page === null ? Effect.succeed(true) : Effect.never)),
      );
      const went = yield* Effect.raceAllFirst([
        // It waits no longer than it was asked to, with the page still on its way.
        Effect.andThen(Deferred.await(answered), Effect.never),
        late,
        Effect.catch(wake(ref, wakes, drive), (error) =>
          sleeping.get(ref) === asleep ? Effect.succeed(true) : Effect.fail(error),
        ),
      ]);
      if (!went) return yield* awake;
      const page = drives ? yield* Deferred.await(answered) : null;
      const entry = entries.get(ref);
      if (entry !== undefined) return page ?? (yield* entry.tab.driver.state);
      return sleeping.has(ref) ? pageAsleep(asleep) : yield* failed("no-tab");
    });

    /** `step`, on a tab that is awake: a bot's or a viewer's hand on a sleeping one wakes it. */
    const awake =
      <I extends { readonly tab: BrowserTabRef }, A>(
        step: (input: I) => Effect.Effect<A, BrowserHostError>,
      ) =>
      (input: I) =>
        Effect.andThen(wakeForServer(input.tab), () => step(input));

    // -----------------------------------------------------------------------
    // The page host the server drives

    const reported = () => [...entries.values()].filter((entry) => entry.reported && !entry.ended);
    // The page draws where the bot points too; while it draws, the driver waits for the pointer (`drawn`).
    const pointer = (event: Extract<BrowserHostEvent, { readonly type: "pointer" }>) =>
      Effect.andThen(
        Effect.sync(() => {
          const drawing = entries.get(event.tab)?.drawing;
          if (drawing !== undefined) run(drawing.point(event));
        }),
        tell(event),
      );
    /** Whether the person can see `view` where it is shown: its window is on the screen, neither hidden nor minimized. */
    const inSight = (view: WebContentsView) => {
      const home = homes.get(view);
      return (
        home !== undefined &&
        home !== shelf &&
        open(home) &&
        home.isVisible() &&
        !home.isMinimized()
      );
    };
    // The page draws them itself, so its drawing starts them over with each new document.
    const tabCalls = driverTabCalls(drivers, pointer, (tab) => {
      const entry = entries.get(tab);
      if (entry === undefined) return Effect.succeed(null);
      return Effect.map(entry.drawing.drawnFor(inSight(entry.tab.view)), (drawn) =>
        drawn ? "page" : null,
      );
    });
    /** A step of the server's on the tab's page, once the app's own view over it has given way. */
    const driving = <A>(ref: BrowserTabRef, effect: Effect.Effect<A, BrowserHostError>) =>
      Effect.suspend(() => {
        const entry = entries.get(ref);
        return entry === undefined || options.driving === undefined
          ? effect
          : Effect.andThen(options.driving(entry.tab), effect);
      });
    /** A step of the server's on the tab's page, painting while it runs. */
    const paintingWhile = <A>(ref: BrowserTabRef, effect: Effect.Effect<A, BrowserHostError>) =>
      Effect.suspend(() => {
        const entry = entries.get(ref);
        const step = driving(ref, effect);
        return entry === undefined ? step : entry.tab.painting(step);
      });
    /**
     * A bot's fill of the page with a secret: the page takes none of the person's input from
     * before it until it ends, so no key of theirs lands among the values, and the app shows a
     * still of the page meanwhile, captured while the page paints.
     */
    const holdingWhile = <A>(ref: BrowserTabRef, effect: Effect.Effect<A, BrowserHostError>) =>
      Effect.suspend(() => {
        const entry = entries.get(ref);
        if (entry === undefined) return effect;
        const { tab } = entry;
        return tab.painting(
          tab.holding(
            Effect.acquireUseRelease(
              tellApp({ type: "held", tab: ref, held: true }),
              () => driving(ref, effect),
              () => tellApp({ type: "held", tab: ref, held: false }),
            ),
          ),
        );
      });
    /** A picture of the page for a bot: the page's own, without the bots' pointers in it. */
    const unmarked = <A>(ref: BrowserTabRef, capture: Effect.Effect<A, BrowserHostError>) =>
      Effect.suspend(() => {
        const entry = entries.get(ref);
        return entry === undefined
          ? capture
          : Effect.scoped(Effect.andThen(entry.drawing.hidden, capture));
      });

    const hostFor = Effect.fn("DesktopBrowser.hostFor")(function* (
      device: DeviceId,
    ): Effect.fn.Return<PageHost, never, Scope.Scope> {
      /** The shared tabs the last hello named. */
      let named: ReadonlyArray<BrowserTabRef> = [];
      /** `device`'s server heard of the tab: told again, it is no longer one opened again. */
      const heard = (ref: BrowserTabRef) => {
        const heardOf = shownOf(ref);
        if (heardOf === undefined) return;
        heardOf.heardBy = device;
        heardOf.restoredFor = null;
      };
      // What is told from the hello on waits for the server to ask for the events, as a tab may
      // open or its page arrive meanwhile.
      const told = yield* helloEvents(toServer);
      return {
        hello: Effect.gen(function* () {
          // A link starts with its hello: what a link that ended asked for no longer holds, so no
          // tab keeps a viewer's area the server that asked for it can no longer take back.
          yield* Effect.forEach(
            entries.values(),
            (entry) => Effect.ignore(entry.viewer.asked(null)),
            {
              discard: true,
            },
          );
          for (const asleep of sleeping.values()) {
            asleep.area = null;
            run(asleep.coming?.entry?.viewer.asked(null) ?? Effect.void);
          }
          // The tabs as they are now: whatever is told from here on reaches the server after them.
          const { open, resting } = yield* told.hello(
            Effect.sync(() => ({ open: reported(), resting: [...sleeping.values()] })),
          );
          // Only shared tabs: a private one is never the server's to know. One that sleeps is
          // open all the same.
          const tabs = [
            ...(yield* Effect.forEach(open, (entry) => entry.tab.driver.state)),
            ...resting.map(pageAsleep),
          ];
          const listed = [
            ...open.map((entry) => ({ ref: entry.tab.ref, kept: entry })),
            ...resting.map((asleep) => ({ ref: asleep.ref, kept: asleep })),
          ];
          const restored = listed
            .filter(({ kept }) => kept.restoredFor === device)
            .map(({ ref }) => ref);
          named = tabs.map((tab) => tab.tab);
          return {
            protocol: BROWSER_HOST_PROTOCOL_VERSION,
            host: { kind: "desktop", device },
            platform: { os: platformOf(), arch: archOf() },
            browser: { version: process.versions.chrome, userAgent: shared.getUserAgent() },
            capabilities: {
              screencast: true,
              input: true,
              cookies: true,
              storage: true,
              indexedDb: true,
              files: true,
              changeEvents: true,
              nativeView: true,
              pointers: true,
              automation: true,
              icons: true,
              groups: true,
              emulation: true,
              logins: true,
              snapshotBoxes: true,
              readers: true,
              forms: true,
              cards: true,
              siteSignIns: true,
              ...(options.storeExtensions === undefined
                ? {}
                : { storeExtensions: true, extensionChanges: true }),
              ...(options.extensions === undefined ? {} : { extensionSites: true }),
            },
            ...(cookieStore === undefined ? {} : { cookieStore }),
            browserRun,
            tabs,
            icons: listed.flatMap(({ ref, kept }) =>
              kept.icon === null ? [] : [{ tab: ref, icon: kept.icon }],
            ),
            groups: listed.flatMap(({ ref, kept }) =>
              kept.group === null ? [] : [{ tab: ref, group: kept.group }],
            ),
            paints: paintsNow,
            ...(restored.length === 0 ? {} : { restored }),
          };
        }),
        // A tab opened again after the hello is told as one, to its own device's server alone.
        // The server takes the events once it took the hello in: the tabs the hello named are its,
        // and what was told since the hello listed them comes first.
        events: told.events.pipe(
          Stream.map((event) =>
            event.type === "tab.opened" && shownOf(event.page.tab)?.restoredFor === device
              ? { ...event, restored: true as const }
              : event,
          ),
          Stream.tap((event) =>
            Effect.sync(() => {
              if (event.type === "tab.opened") heard(event.page.tab);
            }),
          ),
          Stream.onStart(Effect.sync(() => named.forEach(heard))),
        ),
        open: Effect.fn("DesktopBrowser.open")(function* (input) {
          // The private windows are the person's alone: no server opens a tab in them.
          if (input.private)
            return yield* failed("refused", "A private tab opens only in the app, by the person.");
          // An open of a tab still opening waits until it is open and at its page, so one
          // tab never has two views and every open answers with the page asked for.
          for (let pending = opening.get(input.tab); pending !== undefined;) {
            yield* Deferred.await(pending);
            pending = opening.get(input.tab);
          }
          yield* wake(input.tab, "page", "server");
          const existing = entries.get(input.tab);
          if (existing !== undefined) return yield* existing.tab.driver.state;
          // Taken with no yield since the checks above, so no other open slips in between.
          const opened = Deferred.makeUnsafe<void>();
          opening.set(input.tab, opened);
          return yield* Effect.gen(function* () {
            const tab = yield* openTab({
              ref: input.tab,
              private: false,
              reported: true,
              background: input.background,
              announce: false,
              automated: input.automated === true,
              group: input.group ?? null,
              history: null,
            });
            // The server opened it: it knows it.
            heard(tab.ref);
            if (input.url === undefined) return yield* tab.driver.state;
            return yield* tab.painting(
              tab.driver.navigate(
                { kind: "url", url: input.url },
                { readiness: input.readiness, timeoutMs: input.timeoutMs },
              ),
            );
          }).pipe(
            Effect.ensuring(
              Effect.suspend(() => {
                opening.delete(input.tab);
                return Deferred.succeed(opened, undefined);
              }),
            ),
          );
        }),
        close: (ref) =>
          Effect.suspend(() => {
            return entries.get(ref)?.reported === false ? Effect.void : closeTab(ref);
          }),
        ...tabCalls,
        dialog: awake(tabCalls.dialog),
        fillLogin: ({ tab, ...login }) =>
          Effect.andThen(wakeForServer(tab), () => {
            const logins = entries.get(tab)?.logins;
            return logins === null || logins === undefined
              ? Effect.fail(new BrowserHostError({ reason: "no-tab" }))
              : logins
                  .fill(login)
                  .pipe(
                    Effect.tap((result) =>
                      result._tag === "filled" ? tellApp({ type: "filled", tab }) : Effect.void,
                    ),
                  );
          }),
        takeLogin: ({ tab, offer }) =>
          Effect.suspend(() => {
            const taken = entries.get(tab)?.logins?.take(offer) ?? null;
            return taken === null
              ? Effect.fail(new BrowserHostError({ reason: "invalid-target" }))
              : Effect.succeed(taken);
          }),
        readLogin: ({ tab, offer }) =>
          Effect.suspend(() => {
            const read = entries.get(tab)?.logins?.read(offer) ?? null;
            return read === null
              ? Effect.fail(new BrowserHostError({ reason: "invalid-target" }))
              : Effect.succeed(read);
          }),
        signInAsked: ({ tab }) =>
          Effect.suspend(() => {
            if (shownOf(tab) === undefined)
              return Effect.fail(new BrowserHostError({ reason: "no-tab" }));
            const origin = signInOf(tab)?.siteOrigin() ?? null;
            return Effect.succeed(
              origin === null ? null : Option.getOrNull(decodeSignInAsked({ origin })),
            );
          }),
        answerSignIn: ({ tab, origin, username, password }) =>
          Effect.suspend(() => {
            const signIn = signInOf(tab);
            return signIn === null
              ? Effect.fail(new BrowserHostError({ reason: "no-tab" }))
              : Effect.succeed(
                  signIn.answerSaved(origin, {
                    username: username === null ? "" : Redacted.value(username),
                    password: Redacted.value(password),
                  }),
                );
          }),
        autofill: ({ tab, ...form }) =>
          Effect.andThen(wakeForServer(tab), () => {
            const forms = entries.get(tab)?.forms;
            return forms === null || forms === undefined
              ? Effect.fail(new BrowserHostError({ reason: "no-tab" }))
              : forms
                  .fill(form)
                  .pipe(
                    Effect.tap((result) =>
                      result._tag === "filled" ? tellApp({ type: "filled", tab }) : Effect.void,
                    ),
                  );
          }),
        confirmCard: ({ tab, label }) =>
          Effect.suspend(() => {
            const forms = entries.get(tab)?.forms;
            return forms === null || forms === undefined
              ? Effect.fail(new BrowserHostError({ reason: "no-tab" }))
              : forms.confirmCard(label);
          }),
        takeForm: ({ tab, offer }) =>
          Effect.suspend(() => {
            const taken = entries.get(tab)?.forms?.take(offer) ?? null;
            return taken === null
              ? Effect.fail(new BrowserHostError({ reason: "invalid-target" }))
              : Effect.succeed(taken);
          }),
        readForm: ({ tab, offer }) =>
          Effect.suspend(() => {
            const read = entries.get(tab)?.forms?.read(offer) ?? null;
            return read === null
              ? Effect.fail(new BrowserHostError({ reason: "invalid-target" }))
              : Effect.succeed(read);
          }),
        automation: ({ tab, automated, helpWaits = false }) =>
          Effect.suspend(() => {
            const told = shownOf(tab);
            if (told !== undefined) told.helpWaits = helpWaits;
            // Said of every shared tab as a link starts: it is no hand on the page, and wakes none.
            const asleep = sleeping.get(tab);
            if (asleep !== undefined) {
              asleep.automated = automated;
              return tellApp({ type: "automated", tab, automated });
            }
            const entry = entries.get(tab);
            if (entry === undefined || !entry.reported) return Effect.fail(failed("no-tab"));
            return Effect.andThen(
              entry.tab.automation(automated),
              // A page that held what a bot may not have loads again without it first.
              Effect.andThen(
                options.permissions.automation(entry.tab, automated),
                tellApp({ type: "automated", tab, automated }),
              ),
            );
          }),
        // Asked by a viewer who opens the tab, who waits on no site for it: a sleeping one keeps
        // the area, and wakes at it. One who leaves wakes none.
        emulate: ({ tab, view }) =>
          Effect.suspend(() => {
            const asleep = sleeping.get(tab);
            if (asleep !== undefined) {
              asleep.area = view;
              if (view !== null) run(wake(tab, "page", "server"));
              return asleep.coming?.entry?.viewer.asked(view) ?? Effect.void;
            }
            const entry = entries.get(tab);
            return entry === undefined || !entry.reported
              ? Effect.fail(failed("no-tab"))
              : entry.viewer.asked(view);
          }),
        navigate: (input) =>
          Effect.suspend(() => {
            const asleep = sleeping.get(input.tab);
            const go = paintingWhile(input.tab, tabCalls.navigate(input));
            return asleep === undefined ? go : navigateAsleep(asleep, input, go);
          }),
        fill: awake((input) => holdingWhile(input.tab, tabCalls.fill(input))),
        // As for a login: none of the person's keys lands among the address's values.
        fillForm: awake((input) => holdingWhile(input.tab, tabCalls.fillForm(input))),
        act: (input) =>
          Effect.andThen(wakeForServer(input.tab), () => {
            // The server is another computer: an upload gives the page only files it sent for this tab.
            const { action } = input;
            const sent = entries.get(input.tab)?.sent;
            if (
              action.action === "upload" &&
              !action.paths.every((path) => sent?.has(path) === true)
            ) {
              return Effect.fail(
                failed("invalid-target", "Only a file sent for this tab can be uploaded."),
              );
            }
            return paintingWhile(input.tab, tabCalls.act(input));
          }),
        evaluate: awake((input) => paintingWhile(input.tab, tabCalls.evaluate(input))),
        input: awake((input) => driving(input.tab, tabCalls.input(input))),
        probe: awake((input) => driving(input.tab, tabCalls.probe(input))),
        waitFor: awake((input) => paintingWhile(input.tab, tabCalls.waitFor(input))),
        snapshot: awake((input) =>
          paintingWhile(
            input.tab,
            input.includeImage === true
              ? unmarked(input.tab, tabCalls.snapshot(input))
              : tabCalls.snapshot(input),
          ),
        ),
        changes: awake((input) => paintingWhile(input.tab, tabCalls.changes(input))),
        screenshot: awake((input) =>
          paintingWhile(input.tab, unmarked(input.tab, tabCalls.screenshot(input))),
        ),
        screencast: (input) =>
          Stream.unwrap(
            Effect.gen(function* () {
              // A list of tabs is no use of one.
              if (input.still === true && sleeping.get(input.tab)?.waking === null)
                return Stream.empty;
              yield* wake(input.tab, "page", "server");
              // Painting for as long as someone watches, though the tab is hidden.
              const entry = entries.get(input.tab);
              if (entry?.reported === true) yield* entry.tab.paint;
              // The page draws the bots' pointers while it is watched, as the person here sees them.
              if (entry !== undefined) yield* entry.drawing.watched;
              return tabCalls.screencast(input);
            }),
          ),
        putFile: ({ tab, name, bytes }) =>
          Effect.andThen(wakeForServer(tab), () => {
            const entry = entries.get(tab);
            if (entry === undefined || !entry.reported) return Effect.fail(failed("no-tab"));
            return Effect.try({
              try: () => {
                const folder = NodePath.join(entry.files, randomId(8));
                NodeFS.mkdirSync(folder, { recursive: true });
                const path = NodePath.join(folder, savedName(name));
                NodeFS.writeFileSync(path, bytes);
                entry.sent.add(path);
                return { path };
              },
              catch: (cause) => failed("page", `The file was not kept: ${String(cause)}`),
            });
          }),
        takeDownload: ({ download }) =>
          Effect.suspend(() => {
            const folder = downloads.get(download);
            if (folder === undefined)
              return Effect.fail(failed("invalid-target", "No such download waits."));
            downloads.delete(download);
            return Effect.try({
              try: () => {
                const [name] = NodeFS.readdirSync(folder);
                if (name === undefined) throw new Error("The download's file is gone.");
                return { bytes: new Uint8Array(NodeFS.readFileSync(NodePath.join(folder, name))) };
              },
              catch: (cause) => failed("invalid-target", String(cause)),
            }).pipe(
              Effect.ensuring(
                Effect.sync(() => NodeFS.rmSync(folder, { recursive: true, force: true })),
              ),
            );
          }),
        readCookies: Effect.map(signIns.readCookies, (cookies) => ({ cookies })),
        writeCookies: ledger.write,
        readStorage: ({ origins, indexedDb }) =>
          Effect.map(signIns.readStorage(origins, indexedDb), (read) => ({ origins: read })),
        writeStorage: (origins) => signIns.writeStorage(origins, sharedShows),
        clearStorage: Effect.fn("DesktopBrowser.clearStorage")(function* (clear) {
          const cleared = "all" in clear ? null : new Set(clear.origins);
          const ofThem = (url: string) => {
            const origin = originOf(url);
            return origin !== null && (cleared === null || cleared.has(origin));
          };
          // The site data of the store itself, an origin's in every site's pages it is embedded
          // in too, then what open tabs of them keep in their memory.
          yield* Effect.tryPromise({
            try: () =>
              cleared === null
                ? shared.clearStorageData({ storages: CLEARED_STORAGE })
                : shared.clearData({
                    dataTypes: CLEARED_DATA,
                    origins: [...cleared],
                    originMatchingMode: "origin-in-all-contexts",
                  }),
            catch: (cause) => failed("page", `Site data was not cleared: ${String(cause)}`),
          });
          // A tab that wakes from now on is given none of it.
          forgetKept(ofThem);
          for (const entry of entries.values()) {
            const { contents } = entry.tab;
            if (entry.tab.private || contents.isDestroyed()) continue;
            for (const frame of framesOf(contents).filter(({ origin }) => ofThem(origin))) {
              yield* Effect.promise(() =>
                frame.executeJavaScript("sessionStorage.clear()").catch(() => undefined),
              ).pipe(Effect.timeoutOption(SESSION_CLEAR_MS));
            }
            if (!ofThem(contents.getURL())) continue;
            // What it held is cleared by now: the page's `beforeunload` does not keep it.
            entry.tab.dialogs.reload();
          }
          // Again, for a tab that slept before its page was cleared.
          forgetKept(ofThem);
        }),
        storeExtensions:
          options.storeExtensions?.held ??
          Stream.fail(new BrowserHostError({ reason: "unsupported" })),
        extensionCard: (id) =>
          options.storeExtensions === undefined
            ? Effect.fail(new BrowserHostError({ reason: "unsupported" }))
            : options.storeExtensions.card(id),
        changeExtensions: (changes) =>
          options.storeExtensions === undefined
            ? Effect.fail(new BrowserHostError({ reason: "unsupported" }))
            : options.storeExtensions.change(changes),
        readExtensions: (input) =>
          options.extensions === undefined
            ? Effect.fail(new BrowserHostError({ reason: "unsupported" }))
            : options.extensions.readExtensions(input),
        extensionSite: (input) =>
          options.extensions === undefined
            ? Effect.fail(new BrowserHostError({ reason: "unsupported" }))
            : options.extensions.extensionSite(input),
      };
    });

    // -----------------------------------------------------------------------
    // The app's own view

    yield* Effect.addFinalizer(() =>
      Effect.gen(function* () {
        yield* Effect.forEach([...entries.keys(), ...sleeping.keys()], closeTab, {
          discard: true,
        });
        for (const [, folder] of downloads) NodeFS.rmSync(folder, { recursive: true, force: true });
        shared.off("will-download", onDownload);
      }),
    );

    return {
      hostFor,
      tab: (ref) => entries.get(ref)?.tab,
      asleep: (ref) => sleeping.get(ref),
      askedIn: (ref) => {
        let at = ref;
        for (let from = comingFrom.get(at); from !== undefined; from = comingFrom.get(at))
          at = from;
        return at === ref || entries.has(at) || sleeping.has(at) ? at : null;
      },
      sleep,
      wake: (ref, to) => wake(ref, to),
      stopWaking: (ref) => {
        const asleep = sleeping.get(ref);
        if (asleep === undefined || asleep.waking === null) return;
        const { coming } = asleep;
        if (coming?.page === "came") coming.contents.stop();
        else
          run(sleepsOn(asleep, failed("page", "The tab's page was stopped before it came."), true));
      },
      heldByOpener: (ref) => {
        const mine = entries.get(ref)?.tab.contents;
        if (mine === undefined || mine.isDestroyed()) return false;
        return [...entries.values()].some(({ tab: { contents } }) => {
          if (contents.isDestroyed() || contents === mine) return false;
          return openedBy(contents) === mine || openedBy(mine) === contents;
        });
      },
      helpWaits: (ref) => shownOf(ref)?.helpWaits ?? false,
      muteAsleep: (ref, muted) => {
        const asleep = sleeping.get(ref);
        if (asleep !== undefined) asleep.muted = muted;
      },
      icon: (ref) => shownOf(ref)?.icon ?? null,
      siteIcon: sharedIcons.known,
      heardBy: (ref) => shownOf(ref)?.heardBy ?? null,
      forgetHeard: () => {
        for (const each of [...entries.values(), ...sleeping.values()]) {
          each.heardBy = null;
          each.restoredFor = null;
        }
      },
      tabs: () => [...entries.values()].map((entry) => entry.tab),
      tabOf: (contents) => entryOf(contents)?.tab,
      local: Stream.fromPubSub(toApp),
      openForPerson: Effect.fn("DesktopBrowser.openForPerson")(function* ({
        url,
        private: isPrivate,
        history,
        ref = mintRef(),
      }) {
        if (url !== undefined && !pageMayGo(url))
          return yield* failed("refused", "A tab cannot show that address.");
        if (taken(ref)) return yield* failed("refused", "That tab is open already.");
        const tab = yield* openTab({
          ref,
          private: isPrivate,
          // A private tab the person opens is never the server's to know.
          reported: !isPrivate,
          background: false,
          announce: true,
          automated: false,
          group: null,
          history: history ?? null,
        });
        // A page that fails to load shows its error in the tab.
        if (url !== undefined && history === undefined) {
          yield* Effect.callback<void>((resume) =>
            tab.go(
              url,
              () =>
                void tab.contents
                  .loadURL(url)
                  .catch(() => undefined)
                  .then(() => resume(Effect.void)),
              { dropped: () => resume(Effect.void) },
            ),
          );
        }
        return tab;
      }),
      restore: ({ ref, url, history, icon, automated, muted, device }) => {
        if (taken(ref)) return false;
        const pages =
          history ??
          (url !== "" && pageMayGo(url) ? { pages: [{ url, title: "" }], index: 0 } : null);
        const last = pages === null ? undefined : shownPage(pages);
        // On a page of the app's own, its blank one is named by its address too.
        const shown = last?.url === "about:blank" ? undefined : last;
        const asleep: Asleep = {
          ref,
          url: shown?.url ?? "",
          title: shown?.title ?? "",
          history: pages,
          pages,
          icon,
          pageId: pageless++,
          automated,
          muted,
          size: null,
          area: null,
          // The strip keeps the groups of the last run.
          group: null,
          restoredFor: device,
          heardBy: device,
          helpWaits: false,
          kept: new Map(),
          going: null,
          waking: null,
          coming: null,
        };
        sleeping.set(ref, asleep);
        run(tell({ type: "tab.opened", page: pageAsleep(asleep), opener: null, private: false }));
        return true;
      },
      revive: Effect.fn("DesktopBrowser.revive")(function* ({
        ref,
        private: isPrivate,
        url,
        bare,
        history,
      }) {
        if (taken(ref)) return yield* failed("refused", "That tab is open already.");
        const tab = yield* openTab({
          ref,
          private: isPrivate,
          reported: !isPrivate,
          background: true,
          announce: true,
          // The server tells it again whether a bot is on it, as it takes it back.
          automated: false,
          group: null,
          history,
        });
        if (history === null && url !== "" && pageMayGo(url)) {
          tab.go(url, () => void tab.contents.loadURL(url).catch(() => undefined), { bare });
        }
        return tab;
      }),
      close: closeTab,
      grouped: (grouping) =>
        Effect.forEach(
          grouping,
          ({ ref, group }) =>
            Effect.suspend(() => {
              const asleep = sleeping.get(ref);
              if (asleep !== undefined && !sameGroup(asleep.group, group)) {
                asleep.group = group;
                return tell({ type: "tab.changed", page: pageAsleep(asleep), group });
              }
              const entry = entries.get(ref);
              if (entry === undefined || entry.ended || sameGroup(entry.group, group)) {
                return Effect.void;
              }
              entry.group = group;
              if (!entry.reported) return Effect.void;
              return Effect.flatMap(entry.tab.driver.state, (page) =>
                tell({ type: "tab.changed", page, group }),
              );
            }),
          { discard: true },
        ),
      focus: (ref) =>
        Effect.suspend(() => {
          // A private tab in front is none the server may know of.
          const shared = ref !== null && (sleeping.has(ref) || entries.get(ref)?.reported === true);
          focused = shared ? ref : null;
          return tell({ type: "tab.focused", tab: paintsNow ? focused : null, paints: paintsNow });
        }),
      show: (ref, window, bounds) => {
        const entry = entries.get(ref);
        if (entry === undefined) return;
        const { view } = entry.tab;
        moveTo(view, window);
        view.setBounds(bounds);
        view.setVisible(true);
        run(entry.drawing.shown(true));
      },
      hide: (ref) => {
        const entry = entries.get(ref);
        if (entry === undefined) return;
        entry.tab.view.setVisible(false);
        run(entry.drawing.shown(false));
      },
      cover: (ref) => {
        entries.get(ref)?.tab.view.setVisible(false);
      },
      evacuate: (window) => {
        for (const [view, home] of homes) {
          if (home !== window) continue;
          park(view, window);
          const entry = [...entries.values()].find((entry) => entry.tab.view === view);
          if (entry !== undefined) run(entry.drawing.shown(false));
        }
        tellPaints(window);
      },
      unshelve: (window) => {
        if (options.onScreen === undefined) return;
        for (const [view, home] of homes) if (home === shelf) moveTo(view, window);
        tellPaints();
      },
      personUsed: (ref) =>
        Effect.suspend(() => {
          const entry = entries.get(ref);
          // A download the page begins now is the person's, not a bot's.
          entry?.tab.personUsed();
          if (entry !== undefined) run(entry.viewer.personUsed);
          return entry?.reported === true || sleeping.has(ref)
            ? tell({ type: "person.input", tab: ref })
            : Effect.void;
        }),
      forgetSignIns,
      bringInSignIns: Effect.fn("DesktopBrowser.bringInSignIns")(function* (
        cookies: ReadonlyArray<BrowserCookie>,
      ) {
        const held = new Set((yield* signIns.readCookies).map(cookieKeyOf));
        const fresh = cookies.filter((cookie) => !held.has(cookieKeyOf(cookie)));
        const added: Array<BrowserCookie> = [];
        // A cookie Chromium refuses fails its whole batch, which is then written one by one.
        for (let at = 0; at < fresh.length; at += IMPORT_BATCH) {
          const batch = fresh.slice(at, at + IMPORT_BATCH);
          const whole = yield* signIns.writeCookies({ set: batch, removed: [] }).pipe(
            Effect.as(true),
            Effect.orElseSucceed(() => false),
          );
          if (whole) {
            added.push(...batch);
            continue;
          }
          for (const cookie of batch) {
            const written = yield* signIns.writeCookies({ set: [cookie], removed: [] }).pipe(
              Effect.as(true),
              Effect.orElseSucceed(() => false),
            );
            if (written) added.push(cookie);
          }
        }
        return added;
      }),
      loginOffer: (ref) => entries.get(ref)?.logins?.offer() ?? null,
      dismissLoginOffer: (ref, offer) => entries.get(ref)?.logins?.dismiss(offer),
      signIn: (ref) => signInOf(ref)?.shown() ?? null,
      answerSignIn: (ref, id, login) => {
        signInOf(ref)?.answer(id, login);
      },
      cancelSignIn: (ref, id) => signInOf(ref)?.cancel(id),
      suggestPassword: (ref) =>
        Effect.suspend(() => {
          const entry = entries.get(ref);
          if (entry?.logins === null || entry?.logins === undefined) return Effect.void;
          return entry.logins.suggest(entry.tab.contents.getURL()).pipe(
            Effect.flatMap((answer) =>
              answer === "filled" ? tellApp({ type: "filled", tab: ref }) : Effect.void,
            ),
            Effect.ignore,
          );
        }),
      formOffer: (ref) => entries.get(ref)?.forms?.offer() ?? null,
      dismissFormOffer: (ref, offer) => entries.get(ref)?.forms?.dismiss(offer),
      presence: (tabs) =>
        Effect.suspend(() => {
          present = tabs;
          return Effect.forEach(
            [...entries.values()],
            (entry) => {
              const found = entry.tab.private
                ? undefined
                : tabs.find((presence) => presence.tab === entry.tab.ref);
              return entry.drawing.onTab(found === undefined ? null : found);
            },
            { concurrency: "unbounded", discard: true },
          );
        }),
    };
  });
