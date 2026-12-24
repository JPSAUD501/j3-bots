// SPDX-License-Identifier: AGPL-3.0-or-later
// The launch flags follow T3 Code v0.1.13,
// apps/server/src/preview/ServerBrowserContexts.ts (MIT License, Copyright (c)
// 2026 T3 Tools Inc.; see packages/browser/NOTICE), with the changes the 0.16
// browser spike measured: full Chrome for Testing and a device scale factor of
// 1. Changed here: the browser says what it is (decision 0112), so none of its
// identity or of its automation is hidden.
import {
  BROWSER_HOST_PROTOCOL_VERSION,
  type BrowserCookieChanges,
  BrowserDownloadId,
  BrowserExtensionId,
  BrowserHostError,
  type BrowserHostEvent,
  type BrowserHostExtension,
  type BrowserHostHello,
  BrowserIndexedDb,
  type BrowserOriginStorage,
  type BrowserStorageWritten,
  type BrowserTabIcon,
  BrowserTabRef,
  MAX_ATTACHMENT_NAME_LENGTH,
  MAX_ATTACHMENT_SIZE,
} from "@j3-bots/contracts";
import {
  cdpParamOf,
  cdpRemovalOf,
  cookieOfCdp,
  DRIVER_CAPABILITIES,
  type DriverPage,
  driverTabCalls,
  hostErrorOf,
  fetchIconFile,
  helloEvents,
  type IconNetwork,
  iconOrigin,
  makeIconFetch,
  makeDriverPage,
  makeSiteIcons,
  opensNewTab,
  pageIconsOf,
  pageIconsScript,
  type PageHost,
  type PageHostPayload,
  readDatabases,
  replaceDatabases,
  sessionReach,
} from "@j3-bots/browser";
import {
  BUNDLED_EXTENSIONS,
  decodeSiteOn,
  decodeSiteTurned,
  ExtensionManifestJson,
  localizedManifest,
  type SiteMode,
  siteSwitchOf,
  type SiteTurn,
  type SwitchableSite,
} from "@j3-bots/browser/extensions";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Encoding from "effect/encoding/Hex";
import * as Exit from "effect/Exit";
import * as FiberSet from "effect/FiberSet";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Random from "effect/Random";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import {
  type Browser,
  type BrowserContext,
  type CDPSession,
  chromium,
  type Download,
  type Page,
} from "playwright-core";
import { CHROME_VERSION, type ChromePlatform } from "./chrome.ts";

/** What `Browser.getVersion` answers, of which the host tells the user agent. */
const BrowserVersion = Schema.Struct({ userAgent: Schema.String });
const decodeManifest = Schema.decodeUnknownEffect(ExtensionManifestJson);
const decodeExtensionId = Schema.decodeUnknownOption(BrowserExtensionId);
const BUNDLED = new Set<BrowserExtensionId>(BUNDLED_EXTENSIONS.map((extension) => extension.id));

/** How long a page of an extension's own may take to answer for its switch for a site. */
const EXTENSION_PAGE_MS = 15_000;
const decodeBrowserVersion = Schema.decodeUnknownEffect(BrowserVersion);

/**
 * The launch switches beyond Playwright's own. The browser stays what it is
 * under Playwright: Chrome for Testing, headless, under automation, which
 * its user agent (`HeadlessChrome`) and `navigator.webdriver` say. FedCM is
 * off: its account chooser is the browser's own window, which no viewer
 * shows, so "Sign in with Google" buttons fall back to their pop-up. It is
 * a Blink feature here, as Playwright sets `--disable-features` itself and
 * a second one would replace its list.
 */
const SERVER_BROWSER_ARGS: ReadonlyArray<string> = [
  "--force-device-scale-factor=1",
  "--disable-blink-features=FedCm",
  "--no-first-run",
  "--no-default-browser-check",
  "--disable-background-networking",
];

/** Cookies as `Storage.getCookies` answers, each read by the shared mapping. */
const CdpCookies = Schema.Struct({ cookies: Schema.Array(Schema.Unknown) });

/** An origin's databases as a page of it read them, or that it could not. */
const decodeDatabasesRead = Schema.decodeUnknownEffect(
  Schema.Union([
    Schema.Struct({ readable: Schema.Literal(true), databases: Schema.Array(BrowserIndexedDb) }),
    Schema.Struct({ readable: Schema.Literal(false) }),
  ]),
);

/** What signing out clears of an origin besides cookies, as `Storage.clearDataForOrigin` names it. */
const CLEARED_STORAGE = [
  "local_storage",
  "indexeddb",
  "cache_storage",
  "service_workers",
  "file_systems",
  "websql",
  "shared_storage",
  "storage_buckets",
].join(",");

/** An address's origin, for http and https alone. */
const webOriginOf = (url: string): string | undefined => {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.origin : undefined;
  } catch {
    return undefined;
  }
};

/** The page size every server tab has, in CSS pixels: a laptop's. */
const VIEWPORT = { width: 1280, height: 800 } as const;

/** The browser could not start: why, as far as the server can tell. */
export class ServerBrowserFailed extends Schema.TaggedError<ServerBrowserFailed>()(
  "ServerBrowserFailed",
  { reason: Schema.Literals(["sandbox", "libraries", "other"]), detail: Schema.String },
) {}

/**
 * What a failed launch's message says of its cause. Chrome says its sandbox
 * failed in its own words ("No usable sandbox"), or Playwright says it for
 * Chrome ("Chromium sandboxing failed").
 */
export const failureOf = (cause: unknown): ServerBrowserFailed => {
  const detail = String(cause).slice(0, 1_000);
  if (/No usable sandbox|setuid sandbox|sandboxing failed|namespace/i.test(detail))
    return new ServerBrowserFailed({ reason: "sandbox", detail });
  if (/error while loading shared libraries|cannot open shared object/i.test(detail))
    return new ServerBrowserFailed({ reason: "libraries", detail });
  return new ServerBrowserFailed({ reason: "other", detail });
};

/** The server's browser while it runs: a page host, and how many tabs it has. */
export interface ServerHost extends PageHost {
  readonly tabCount: Effect.Effect<number>;
  /**
   * Turns `extension`'s own switch for `site` to `to`, as `extensionSite`
   * does, and answers the mode the site had before: null when it was off.
   */
  readonly turnSite: (input: {
    readonly extension: BrowserExtensionId;
    readonly site: SwitchableSite;
    readonly to: SiteTurn;
  }) => Effect.Effect<SiteMode | null, BrowserHostError>;
  /**
   * Reads `url` for a page watch (decision 0127), in a page of the context
   * that is no tab: no list shows it, nothing drives it, and it is closed
   * once read. It has the context's sign-ins, as every page there does.
   */
  readonly readPage: (url: string) => Effect.Effect<RenderedPage, BrowserHostError>;
}

/** A page as the server's browser read it for a watch. */
export interface RenderedPage {
  /** The main document's status; null when the browser had none to give, as from its cache. */
  readonly status: number | null;
  readonly finalUrl: string;
  /** Its rendered text, as the page lays it out. */
  readonly text: string;
  /** Whether it shows a password field. */
  readonly password: boolean;
  /** The start of its markup, where a challenge or a captcha says what it is. */
  readonly markup: string;
}

/** How long a watch's page may take to load, and then to settle. */
const WATCH_LOAD_MS = 30_000;
const WATCH_SETTLE_MS = 5_000;

/** How much of a watch's page's markup is kept, to tell a challenge from the page. */
const WATCH_MARKUP_CHARACTERS = 65_536;

/** What a watch's page shows, read in the page: its laid-out text, and whether a password field is visible. */
const SHOWN_SCRIPT = `({
  text: document.body?.innerText ?? "",
  password: [...document.querySelectorAll("input[type=password]")].some(
    (input) => input instanceof HTMLElement && input.offsetParent !== null,
  ),
})`;
const decodeShown = Schema.decodeUnknownSync(
  Schema.Struct({ text: Schema.String, password: Schema.Boolean }),
);

interface Tab {
  readonly driver: DriverPage;
  readonly scope: Scope.Closeable;
  /**
   * The folder of the files put for the tab's uploads, under a name of the
   * server's own: a ref is not the server's to trust as a path.
   */
  readonly files: string;
  /** The site's icon, as last told: null while it has none. */
  icon: BrowserTabIcon | null;
}

/** 128 bits of randomness, in hex. */
const randomHex = Effect.gen(function* () {
  const bytes = new Uint8Array(16);
  for (let index = 0; index < bytes.length; index++)
    bytes[index] = yield* Random.nextIntBetween(0, 256);
  return Encoding.encode(bytes);
});

/** A ref for a tab the browser opened by itself. */
const mintRef = Effect.map(randomHex, (hex) => BrowserTabRef.make(`tab_${hex}`));

/** A name a site gave a download, as a file name with no folder in it. */
const fileNameOf = (suggested: string): string => {
  const name = suggested
    .replace(/[\\/\u0000-\u001f]/g, "_")
    .trim()
    .slice(0, MAX_ATTACHMENT_NAME_LENGTH);
  return name.length === 0 || name === "." || name === ".." ? "download" : name;
};

/**
 * The switches that load `folders`, the extensions the browser runs, and no
 * other: Playwright turns extensions off unless its own switch is left out.
 * Chrome for Testing takes `--load-extension`, which branded Chrome ignores
 * since 137 (**Read**, Chrome for Testing's notes on it).
 */
const extensionSwitches = (folders: ReadonlyArray<string>) =>
  folders.length === 0
    ? { args: [], ignoreDefaultArgs: [] }
    : {
        args: [
          `--disable-extensions-except=${folders.join(",")}`,
          `--load-extension=${folders.join(",")}`,
        ],
        ignoreDefaultArgs: ["--disable-extensions"],
      };

/**
 * Launches the browser at `executable` over a pipe, which only this process
 * holds, with one context, for as long as the scope lives. Its profile is
 * the folder `profile`, emptied before it starts and removed as it closes:
 * extensions run only in a profile of their own (`launchPersistentContext`),
 * and nothing is kept from one start to the next, not even what a crash
 * left. Sign-ins are written into it through `writeCookies` and
 * `writeStorage`; nothing seeds it at launch. The files a bot uploads and
 * the browser downloads live in a private temporary folder, removed with it.
 */
export const launchServerHost = (input: {
  readonly executable: string;
  readonly platform: ChromePlatform;
  /** The folder its profile is in, the server's own; whatever is there is removed first. */
  readonly profile: string;
  /**
   * Where a site's icon may be fetched from: the public internet alone
   * unless said, as a check whose fake sites are on the loopback says.
   */
  readonly iconNetwork?: IconNetwork;
  /** The folders of the extensions it runs, as `extensions.ts` installs them; none unless said. */
  readonly extensions?: ReadonlyArray<string>;
}): Effect.Effect<
  ServerHost,
  ServerBrowserFailed,
  Scope.Scope | FileSystem.FileSystem | Path.Path
> =>
  Effect.gen(function* () {
    const { platform } = input;

    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const filesRoot = yield* fs
      .makeTempDirectoryScoped({ prefix: "j3-bots-browser-" })
      .pipe(Effect.mapError((cause) => failureOf(cause)));
    const profile = input.profile;
    const emptied = fs.remove(profile, { recursive: true, force: true });
    yield* Effect.acquireRelease(
      Effect.andThen(emptied, fs.makeDirectory(profile, { recursive: true, mode: 0o700 })),
      () => Effect.ignore(emptied),
    ).pipe(Effect.mapError((cause) => failureOf(cause)));
    const switches = extensionSwitches(input.extensions ?? []);
    const context: BrowserContext = yield* Effect.acquireRelease(
      Effect.tryPromise({
        try: () =>
          chromium.launchPersistentContext(profile, {
            executablePath: input.executable,
            headless: true,
            // Chrome's own sandbox: a host that blocks it is set up once, as
            // `j3-bots doctor` says.
            chromiumSandbox: true,
            args: [...SERVER_BROWSER_ARGS, ...switches.args],
            ignoreDefaultArgs: switches.ignoreDefaultArgs,
            viewport: VIEWPORT,
            deviceScaleFactor: 1,
            // A download stays in Playwright's own folder until the server
            // takes it (`download.take`) or the browser closes.
            acceptDownloads: true,
            serviceWorkers: "allow",
            // The server closes it itself as it stops. Playwright, told of the same signal, closed
            // it first, and its tabs were taken for tabs that closed.
            handleSIGTERM: false,
            handleSIGINT: false,
            handleSIGHUP: false,
          }),
        catch: failureOf,
      }),
      (opened) => Effect.promise(() => opened.close()).pipe(Effect.ignore),
    );
    // The blank tab a profile opens with is no tab of a bot's.
    yield* Effect.promise(() =>
      Promise.all(context.pages().map((page) => page.close().catch(() => undefined))),
    );
    const browser: Browser | null = context.browser();
    if (browser === null)
      return yield* new ServerBrowserFailed({ reason: "other", detail: "No browser." });
    const browserCdp = yield* Effect.tryPromise({
      try: () => browser.newBrowserCDPSession(),
      catch: failureOf,
    });
    const { userAgent } = yield* Effect.tryPromise({
      try: () => browserCdp.send("Browser.getVersion"),
      catch: failureOf,
    }).pipe(
      Effect.flatMap(decodeBrowserVersion),
      Effect.catchTag("SchemaError", (error) =>
        Effect.fail(new ServerBrowserFailed({ reason: "other", detail: error.message })),
      ),
    );
    const contextId = yield* Effect.tryPromise({
      try: async () => {
        const probe = await context.newPage();
        const cdp = await context.newCDPSession(probe);
        const info = await cdp.send("Target.getTargetInfo");
        await cdp.detach();
        await probe.close();
        return info.targetInfo.browserContextId;
      },
      catch: failureOf,
    });
    if (contextId === undefined)
      return yield* new ServerBrowserFailed({ reason: "other", detail: "No browser context id." });

    const hostScope = yield* Effect.scope;
    const events = yield* PubSub.unbounded<BrowserHostEvent>();
    yield* Effect.addFinalizer(() => PubSub.shutdown(events));
    // A browser that exits, or crashes, ends the host's events, so the
    // server knows it is gone.
    const disconnected = Deferred.makeUnsafe<void>();
    browser.once("disconnected", () => Deferred.doneUnsafe(disconnected, Exit.void));
    if (!browser.isConnected()) Deferred.doneUnsafe(disconnected, Exit.void);
    const tabs = new Map<BrowserTabRef, Tab>();
    const drivers = new Map<BrowserTabRef, DriverPage>();
    /** The tabs being opened, for an open of the same ref meanwhile. */
    const opening = new Map<BrowserTabRef, Deferred.Deferred<DriverPage, BrowserHostError>>();
    /** Downloads reported and not taken yet. */
    const downloads = new Map<BrowserDownloadId, Download>();
    /** Every origin a frame of a tab showed, which signing out of all sites clears. */
    const shownOrigins = new Set<string>();
    /** The pages the host itself opened, and those it is opening: none is a page's doing. */
    const ownPages = new WeakSet<Page>();
    const makingPages = new Set<Promise<Page>>();
    const newPage = () => {
      const making = context.newPage().then((page) => {
        ownPages.add(page);
        return page;
      });
      makingPages.add(making);
      const made = () => makingPages.delete(making);
      making.then(made, made);
      return making;
    };
    /** The new tabs pages asked for with a click or a key held, by address, until they open. */
    const askedTabs: Array<{ readonly opener: BrowserTabRef; readonly url: string }> = [];
    /** Runs a page's callback's work in the host's scope. */
    const run = yield* FiberSet.makeRuntime<never>();

    const publish = (event: BrowserHostEvent) => PubSub.publish(events, event).pipe(Effect.asVoid);

    // -----------------------------------------------------------------------
    // Site icons: fetched with no sign-in, read up to a cap, and drawn small
    // in the page's own renderer, in a world of their own.

    const icons = makeSiteIcons();
    const iconFetch = yield* makeIconFetch(input.iconNetwork ?? "public");

    /** What `expression` resolves to in an isolated world of `page`'s top frame, or null. */
    const inIconWorld = (page: Page, expression: string) =>
      Effect.tryPromise({
        try: async () => {
          const session = await context.newCDPSession(page);
          try {
            const { frameTree } = await session.send("Page.getFrameTree");
            const world = await session.send("Page.createIsolatedWorld", {
              frameId: frameTree.frame.id,
              worldName: "j3-icons",
            });
            const answer = await session.send("Runtime.evaluate", {
              expression,
              contextId: world.executionContextId,
              awaitPromise: true,
              returnByValue: true,
            });
            const value: unknown = answer.result.value;
            return value;
          } finally {
            await session.detach().catch(() => undefined);
          }
        },
        catch: hostErrorOf,
      }).pipe(Effect.orElseSucceed((): unknown => null));

    /** Tells the server the tab's icon when it is not the one told last. */
    const tellIcon = Effect.fnUntraced(function* (ref: BrowserTabRef, icon: BrowserTabIcon | null) {
      const tab = tabs.get(ref);
      if (tab === undefined || tab.icon === icon) return;
      tab.icon = icon;
      yield* publish({ type: "tab.changed", page: yield* tab.driver.state, icon });
    });

    /** Looks up the icon of the page `page` shows at `url` once it loaded, and tells it. */
    const lookUpIcon = Effect.fnUntraced(function* (ref: BrowserTabRef, page: Page, url: string) {
      const icon = yield* icons.resolve({
        pageUrl: url,
        candidates: pageIconsOf(yield* inIconWorld(page, pageIconsScript)),
        fetch: (icon) => fetchIconFile(icon, url, iconFetch),
        draw: (script) => inIconWorld(page, script),
      });
      // The page may have gone elsewhere meanwhile: then its icon is that page's.
      if (page.url() === url) yield* tellIcon(ref, icon);
    });

    /** Drives `page` as `ref` until the page closes or the host does. */
    const adopt = Effect.fnUntraced(function* (ref: BrowserTabRef, page: Page) {
      const scope = yield* Scope.fork(hostScope);
      const cdp = yield* Effect.tryPromise({
        try: () => context.newCDPSession(page),
        catch: hostErrorOf,
      }).pipe(Effect.tapError(() => Scope.close(scope, Exit.void)));
      const driver = yield* makeDriverPage({
        tab: ref,
        page,
        cdp,
        viewport: { kind: "fixed", ...VIEWPORT, scale: 1 },
        // No authenticator here, and no person at this browser: a page that asks is told no.
        passkeys: { mode: "refuse", reach: sessionReach(cdp) },
        fileRequests: true,
      }).pipe(Scope.provide(scope));
      const files = path.join(filesRoot, yield* randomHex);
      tabs.set(ref, { driver, scope, files, icon: null });
      drivers.set(ref, driver);
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          tabs.delete(ref);
          drivers.delete(ref);
        }).pipe(
          // The files put for the tab's uploads go with it.
          Effect.andThen(fs.remove(files, { recursive: true, force: true })),
          Effect.ignore,
        ),
      ).pipe(Scope.provide(scope));
      // A page of another site shows the icon kept for it at once, and its own once it loaded.
      let iconSite: string | null = null;
      let iconLooked = "";
      yield* driver.changes.pipe(
        Stream.runForEach((state) =>
          Effect.gen(function* () {
            const tab = tabs.get(ref);
            const site = iconOrigin(state.url);
            const changed = {
              type: "tab.changed" as const,
              page: state,
              document: yield* driver.documents,
            };
            if (tab !== undefined && site !== iconSite) {
              iconSite = site;
              tab.icon = icons.known(state.url);
              yield* publish({ ...changed, icon: tab.icon });
            } else yield* publish(changed);
            if (state.loading || site === null || state.url === iconLooked) return;
            iconLooked = state.url;
            yield* lookUpIcon(ref, page, state.url).pipe(Effect.forkIn(scope));
          }),
        ),
        Effect.forkIn(scope),
      );
      page.on("framenavigated", (frame) => {
        const origin = webOriginOf(frame.url());
        if (origin !== undefined) shownOrigins.add(origin);
      });
      // A page this one opens, as a sign-in's pop-up, is a tab of its own,
      // kept on this browser, since it needs its opener.
      page.on("popup", (popup) => {
        run(adoptOpened(popup, ref));
      });
      cdp.on("Page.frameRequestedNavigation", (event) => {
        if (opensNewTab(event)) askedTabs.push({ opener: ref, url: event.url });
      });
      // What a page downloads is reported as it starts, when the server
      // decides whose it is, and again once it finished. The server takes
      // it, or lets it go, by its id.
      page.on("download", (download) => {
        run(
          Effect.gen(function* () {
            const id = BrowserDownloadId.make(`dl_${yield* randomHex}`);
            yield* publish({ type: "download.started", tab: ref, download: id });
            const failure = yield* Effect.promise(() => download.failure());
            if (failure !== null) {
              return yield* publish({
                type: "download.finished",
                tab: ref,
                download: id,
                name: fileNameOf(download.suggestedFilename()),
                size: 0,
                // Playwright names a download stopped before its end `canceled`.
                outcome: failure === "canceled" ? "cancelled" : "failed",
              });
            }
            const file = yield* Effect.promise(() => download.path());
            const info = yield* fs.stat(file);
            downloads.set(id, download);
            yield* publish({
              type: "download.finished",
              tab: ref,
              download: id,
              name: fileNameOf(download.suggestedFilename()),
              size: Number(info.size),
            });
          }).pipe(Effect.ignore),
        );
      });
      /** The tab is gone: its scope closes and the server hears it once. */
      const ended = Effect.fnUntraced(function* (crashed: boolean) {
        if (tabs.get(ref)?.driver !== driver) return;
        yield* Scope.close(scope, Exit.void);
        yield* publish({ type: "tab.closed", tab: ref, crashed });
      });
      // A crashed page stays open and answers nothing more, so it is closed here.
      page.once("crash", () => {
        run(
          ended(true).pipe(
            Effect.andThen(Effect.promise(() => page.close().catch(() => undefined))),
          ),
        );
      });
      page.once("close", () => {
        run(ended(false));
      });
      return driver;
    });

    /** Takes in a page that the page of the tab `opener` opened. */
    const adoptOpened = (page: Page, opener: BrowserTabRef): Effect.Effect<void> =>
      Effect.gen(function* () {
        const opened = yield* adopt(yield* mintRef, page);
        yield* publish({
          type: "tab.opened",
          page: yield* opened.state,
          opener,
          private: false,
        });
      }).pipe(Effect.ignore);

    // A link used with Control, Shift or the middle button opens a page that knows no opener, so
    // no `popup` tells of it. The page asked for it just before, which says whose it is.
    context.on("page", (page) => {
      run(
        Effect.gen(function* () {
          yield* Effect.promise(() => Promise.allSettled(makingPages));
          if (ownPages.has(page) || (yield* send(() => page.opener())) !== null) return;
          const url = page.url();
          const asked = askedTabs.findLast((each) => each.url === url) ?? askedTabs.at(-1);
          if (asked === undefined) return;
          askedTabs.splice(askedTabs.indexOf(asked), 1);
          yield* adoptOpened(page, asked.opener);
        }).pipe(Effect.ignore),
      );
    });

    /**
     * How many picture streams of each tab are open: while one is, someone
     * watches the tab and draws its bots' pointers over the pictures, so a
     * bot's action there waits for its pointer.
     */
    const watching = new Map<BrowserTabRef, number>();
    const tabCalls = driverTabCalls(
      drivers,
      (pointer) => publish(pointer),
      // Viewers draw the pointers over the pictures, each starting them over at a new address.
      (tab) => Effect.sync(() => ((watching.get(tab) ?? 0) > 0 ? "pictures" : null)),
    );
    const counted = (tab: BrowserTabRef, by: 1 | -1) => {
      const count = (watching.get(tab) ?? 0) + by;
      if (count > 0) watching.set(tab, count);
      else watching.delete(tab);
    };
    const screencast: PageHost["screencast"] = (input) =>
      Stream.unwrap(
        Effect.as(
          Effect.acquireRelease(
            Effect.sync(() => counted(input.tab, 1)),
            () => Effect.sync(() => counted(input.tab, -1)),
          ),
          tabCalls.screencast(input),
        ),
      );

    const send = <A>(work: () => Promise<A>) =>
      Effect.tryPromise({ try: work, catch: hostErrorOf });

    const filesFailed = () =>
      new BrowserHostError({ reason: "page", detail: "The file could not be kept." });

    const putFile: PageHost["putFile"] = Effect.fn("ServerHost.putFile")(function* (request) {
      const tab = tabs.get(request.tab);
      if (tab === undefined) return yield* new BrowserHostError({ reason: "no-tab" });
      const folder = path.join(tab.files, yield* randomHex);
      yield* fs.makeDirectory(folder, { recursive: true }).pipe(Effect.mapError(filesFailed));
      const file = path.join(folder, request.name);
      yield* fs.writeFile(file, request.bytes).pipe(Effect.mapError(filesFailed));
      return { path: file };
    });

    const takeDownload: PageHost["takeDownload"] = Effect.fn("ServerHost.takeDownload")(
      function* (request) {
        const download = downloads.get(request.download);
        if (download === undefined)
          return yield* new BrowserHostError({ reason: "invalid-target" });
        downloads.delete(request.download);
        const release = Effect.promise(() => download.delete()).pipe(Effect.ignore);
        const file = yield* send(() => download.path()).pipe(Effect.tapError(() => release));
        const info = yield* fs.stat(file).pipe(
          Effect.mapError(filesFailed),
          Effect.tapError(() => release),
        );
        if (Number(info.size) > MAX_ATTACHMENT_SIZE) {
          yield* release;
          return yield* new BrowserHostError({ reason: "too-large" });
        }
        const bytes = yield* fs
          .readFile(file)
          .pipe(Effect.mapError(filesFailed), Effect.ensuring(release));
        return { bytes };
      },
    );

    const readCookies = send(() =>
      browserCdp.send("Storage.getCookies", { browserContextId: contextId }),
    ).pipe(
      Effect.flatMap((answer) =>
        Schema.decodeEffect(CdpCookies)(answer).pipe(
          Effect.mapError(
            () => new BrowserHostError({ reason: "page", detail: "Unreadable cookies." }),
          ),
        ),
      ),
      Effect.map(({ cookies }) => ({
        cookies: cookies.flatMap((cookie) => Option.toArray(cookieOfCdp(cookie))),
      })),
    );

    const writeCookies = (changes: BrowserCookieChanges) => {
      const params = [...changes.set.map(cdpParamOf), ...changes.removed.map(cdpRemovalOf)];
      return params.length === 0
        ? Effect.void
        : send(() =>
            browserCdp.send("Storage.setCookies", {
              browserContextId: contextId,
              cookies: params.map((param) => ({ ...param })),
            }),
          ).pipe(Effect.asVoid);
    };

    /**
     * Runs `use` in a page of `origin` that no site's code runs in: every
     * request it makes is answered with an empty page, past any service
     * worker of the origin, which would otherwise answer it before the route
     * (**Assumed**: `Network.setBypassServiceWorker` covers the navigation).
     * What it reads and writes is the origin's own storage. A call that is
     * interrupted, as one past its time is, closes the page, and what runs in
     * it stops.
     */
    const inProbe = <A>(origin: string, use: (page: Page, cdp: CDPSession) => Promise<A>) =>
      Effect.tryPromise({
        try: async (signal) => {
          const page = await newPage();
          const close = () => {
            void page.close().catch(() => undefined);
          };
          signal.addEventListener("abort", close, { once: true });
          try {
            const cdp = await context.newCDPSession(page);
            await cdp.send("Network.enable");
            await cdp.send("Network.setBypassServiceWorker", { bypass: true });
            await page.route("**/*", (route) =>
              route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html>" }),
            );
            await page.goto(new URL("/", origin).toString(), { waitUntil: "domcontentloaded" });
            return await use(page, cdp);
          } finally {
            signal.removeEventListener("abort", close);
            await page.close();
          }
        },
        catch: hostErrorOf,
      });

    /** Whether a frame of a tab shows `origin`, so a page of it may hold its databases open. */
    const showsOrigin = (origin: string) =>
      [...tabs.values()].some(({ driver }) =>
        driver.page.frames().some((frame) => webOriginOf(frame.url()) === origin),
      );

    /**
     * Each origin's `localStorage`, and its databases when `indexedDb`: every
     * record of them, in the shape Playwright's `storageState` gives, read in
     * the probe. An origin whose databases hold a value that shape cannot
     * carry comes back without them.
     */
    const readStorage = (input: PageHostPayload<"storage.read">) =>
      Effect.forEach(input.origins, (origin) =>
        inProbe(origin, async (page) => ({
          localStorage: await page.evaluate(() =>
            Object.keys(localStorage).map((name) => ({
              name,
              value: localStorage.getItem(name) ?? "",
            })),
          ),
          databases: input.indexedDb ? await page.evaluate(readDatabases) : undefined,
        })).pipe(
          Effect.flatMap(({ localStorage, databases }) =>
            databases === undefined
              ? Effect.succeed<BrowserOriginStorage>({ origin, localStorage })
              : decodeDatabasesRead(databases).pipe(
                  Effect.mapError(
                    () => new BrowserHostError({ reason: "page", detail: "Unreadable databases." }),
                  ),
                  Effect.map((read): BrowserOriginStorage =>
                    read.readable
                      ? { origin, localStorage, indexedDb: read.databases }
                      : { origin, localStorage },
                  ),
                ),
          ),
        ),
      ).pipe(Effect.map((origins) => ({ origins })));

    /**
     * Replaces each origin's `localStorage`, and its databases where given,
     * from the probe. Databases that differ only in their records are filled
     * again in place, past a tab of the origin that holds them open. One that
     * must be deleted, or opened at another version, waits until no tab
     * shows the origin, so no page of it can hold the change back: until
     * then nothing of the origin is written, it is answered `waiting`, and
     * the sign-ins write it again later. Before that change the origin's
     * service workers are stopped, as they may hold one open too
     * (**Assumed**: nothing else of a context does).
     */
    const writeStorage = (origins: ReadonlyArray<BrowserOriginStorage>) =>
      Effect.forEach(origins, (stored) =>
        inProbe(stored.origin, async (page, cdp) => {
          const databases = stored.indexedDb;
          if (databases !== undefined) {
            const written = await page.evaluate(replaceDatabases, {
              databases,
              versionChanges: false,
            });
            if (written === "version-change") {
              if (showsOrigin(stored.origin)) return "waiting";
              await cdp.send("ServiceWorker.enable");
              await cdp.send("ServiceWorker.stopAllWorkers");
              await page.evaluate(replaceDatabases, { databases, versionChanges: true });
            }
          }
          await page.evaluate((items) => {
            localStorage.clear();
            for (const item of items) localStorage.setItem(item.name, item.value);
          }, stored.localStorage);
          return "written";
        }).pipe(Effect.map((outcome) => (outcome === "waiting" ? [stored.origin] : []))),
      ).pipe(
        Effect.map((outcomes): BrowserStorageWritten => {
          const waiting = outcomes.flat();
          return waiting.length === 0 ? {} : { waiting };
        }),
      );

    /**
     * Deletes the site data of `clear`'s origins, or of every origin a tab
     * showed, besides cookies, from a page of the context: CDP's `Storage`
     * clears the storage of the target's own browser context, as
     * `ServerHost.test.ts` checks. Then each open tab of those origins loses
     * its `sessionStorage`, which
     * CDP does not clear, in every frame of them, and a tab whose page is of
     * one loads again, so no page keeps a sign-in in its memory either.
     */
    const clearStorage = (clear: PageHostPayload<"storage.clear">["clear"]) => {
      const origins = "all" in clear ? [...shownOrigins] : clear.origins;
      const ofThem = (url: string) => {
        const origin = webOriginOf(url);
        return origin !== undefined && ("all" in clear || clear.origins.includes(origin));
      };
      const cleared =
        origins.length === 0
          ? Effect.void
          : send(async () => {
              const page = await newPage();
              try {
                const cdp = await context.newCDPSession(page);
                for (const origin of origins)
                  await cdp.send("Storage.clearDataForOrigin", {
                    origin,
                    storageTypes: CLEARED_STORAGE,
                  });
              } finally {
                await page.close();
              }
            });
      const signedOutTabs = Effect.forEach(
        [...tabs.values()],
        ({ driver }) =>
          send(async () => {
            const { page } = driver;
            for (const frame of page.frames())
              if (ofThem(frame.url()))
                await frame.evaluate(() => sessionStorage.clear()).catch(() => undefined);
            if (ofThem(page.url())) await page.reload({ waitUntil: "commit" });
          }),
        { discard: true },
      );
      return Effect.andThen(cleared, signedOutTabs);
    };

    /**
     * The tab's page: the one open, the one opening, or a new one, so a ref
     * has one page however many ask at once. The opening is listed and its
     * removal set in one step, so no interrupt leaves it listed. Making the
     * page and adopting it cannot be interrupted either, since Playwright
     * makes the page anyway: a page whose adoption fails is closed. A
     * browser that stops answering ends these, as it ends every call.
     */
    const pageFor = (tab: BrowserTabRef): Effect.Effect<DriverPage, BrowserHostError> =>
      Effect.uninterruptibleMask((restore) =>
        Effect.suspend(() => {
          const existing = tabs.get(tab);
          if (existing !== undefined) return Effect.succeed(existing.driver);
          const inFlight = opening.get(tab);
          if (inFlight !== undefined) return restore(Deferred.await(inFlight));
          const made = Deferred.makeUnsafe<DriverPage, BrowserHostError>();
          opening.set(tab, made);
          return send(newPage).pipe(
            Effect.flatMap((page) =>
              adopt(tab, page).pipe(
                Effect.tapError(() => send(() => page.close()).pipe(Effect.ignore)),
              ),
            ),
            Effect.onExit((exit) =>
              Effect.sync(() => {
                opening.delete(tab);
                Deferred.doneUnsafe(made, exit);
              }),
            ),
          );
        }),
      );

    const personsOnly = Effect.fail(
      new BrowserHostError({
        reason: "unsupported",
        detail: "The person's logins and addresses are saved and filled only in the app.",
      }),
    );

    const open: PageHost["open"] = Effect.fn("ServerHost.open")(function* (request) {
      if (request.private)
        return yield* new BrowserHostError({
          reason: "unsupported",
          detail: "A private tab opens only in the app.",
        });
      const driver = yield* pageFor(request.tab);
      if (request.url === undefined) return yield* driver.state;
      return yield* driver.navigate(
        { kind: "url", url: request.url },
        { readiness: request.readiness, timeoutMs: request.timeoutMs },
      );
    });

    const close = (tab: BrowserTabRef) =>
      Effect.suspend(() => {
        const found = tabs.get(tab);
        if (found === undefined) return Effect.void;
        return send(() => found.driver.page.close()).pipe(
          Effect.ignore,
          Effect.andThen(Scope.close(found.scope, Exit.void)),
        );
      });

    const readPage = (url: string) =>
      send(async (): Promise<RenderedPage> => {
        const page = await newPage();
        try {
          const response = await page.goto(url, { waitUntil: "load", timeout: WATCH_LOAD_MS });
          // A page that builds its text with scripts gets a few seconds of quiet to do it.
          await page
            .waitForLoadState("networkidle", { timeout: WATCH_SETTLE_MS })
            .catch(() => undefined);
          const shown = decodeShown(await page.evaluate(SHOWN_SCRIPT));
          const markup = (await page.content()).slice(0, WATCH_MARKUP_CHARACTERS);
          return {
            status: response?.status() ?? null,
            finalUrl: page.url(),
            text: shown.text,
            password: shown.password,
            markup,
          };
        } finally {
          await page.close().catch(() => undefined);
        }
      });

    /**
     * Runs `expression` in the extension `id`'s page `page`, opened for it
     * in a page of the context that is no tab, and closed once it answers.
     */
    const inExtensionPage = (id: BrowserExtensionId, page: string, expression: string) =>
      send(async (): Promise<unknown> => {
        const opened = await newPage();
        try {
          await opened.goto(`chrome-extension://${id}/${page}`, {
            waitUntil: "domcontentloaded",
            timeout: EXTENSION_PAGE_MS,
          });
          return await opened.evaluate(expression);
        } finally {
          await opened.close().catch(() => undefined);
        }
        // uBO Lite reloads itself once as it first starts, which a page that asks then misses.
      }).pipe(Effect.retry({ times: 2, schedule: Schedule.spaced("1 second") }));

    /** The extensions it runs, as their folders' manifests say: each folder is named by its id. */
    const runningExtensions = Effect.forEach(input.extensions ?? [], (folder) =>
      Effect.gen(function* () {
        const id = decodeExtensionId(path.basename(folder));
        if (Option.isNone(id)) return [];
        const manifest = yield* fs
          .readFileString(path.join(folder, "manifest.json"))
          .pipe(Effect.flatMap(decodeManifest), Effect.option);
        if (Option.isNone(manifest)) return [];
        const named = yield* localizedManifest(folder, manifest.value, "en").pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, path),
        );
        return [{ id: id.value, folder, name: named.name, version: manifest.value.version }];
      }),
    ).pipe(Effect.map((each) => each.flat()));

    const notRun = new BrowserHostError({
      reason: "unsupported",
      detail: "The server's browser runs no such extension, or it has no switch for one site.",
    });

    const readExtensions: PageHost["readExtensions"] = Effect.fn("ServerHost.readExtensions")(
      function* ({ site }) {
        const running = yield* runningExtensions;
        return yield* Effect.forEach(running, (extension) =>
          Effect.gen(function* () {
            const switched = siteSwitchOf(extension.id);
            const on =
              site === null || switched === null
                ? null
                : yield* inExtensionPage(extension.id, switched.page, switched.read(site)).pipe(
                    Effect.flatMap(decodeSiteOn),
                    Effect.mapError(() => notRun),
                  );
            return {
              id: extension.id,
              name: extension.name.slice(0, 256),
              version: extension.version.slice(0, 64),
              source: BUNDLED.has(extension.id) ? "bundled" : "store",
              site: on,
            } satisfies BrowserHostExtension;
          }),
        );
      },
    );

    const turnSite: ServerHost["turnSite"] = Effect.fn("ServerHost.turnSite")(function* ({
      extension,
      site,
      to,
    }) {
      const switched = siteSwitchOf(extension);
      const running = yield* runningExtensions;
      if (switched === null || !running.some((each) => each.id === extension)) return yield* notRun;
      const turned = yield* inExtensionPage(extension, switched.page, switched.turn(site, to)).pipe(
        Effect.flatMap(decodeSiteTurned),
        Effect.mapError(() => notRun),
      );
      if (turned.on !== to.on) return yield* notRun;
      return turned.before;
    });

    // What the browser tells while the server takes the hello in, syncing the sign-ins first,
    // waits for it.
    const told = yield* helloEvents(events);
    const hello: Effect.Effect<BrowserHostHello, BrowserHostError> = told.hello(
      Effect.gen(function* () {
        const states = yield* Effect.forEach([...tabs.values()], (tab) => tab.driver.state);
        return {
          protocol: BROWSER_HOST_PROTOCOL_VERSION,
          host: { kind: "server" },
          platform: {
            os: platform.startsWith("linux")
              ? "linux"
              : platform.startsWith("mac")
                ? "darwin"
                : "win32",
            arch: platform === "linux-arm64" || platform === "mac-arm64" ? "arm64" : "x64",
          },
          browser: { version: CHROME_VERSION, userAgent },
          capabilities: {
            screencast: true,
            input: true,
            cookies: true,
            storage: true,
            indexedDb: true,
            files: true,
            icons: true,
            emulation: true,
            extensionSites: true,
            snapshotBoxes: true,
            readers: true,
            fileRequests: true,
            ...DRIVER_CAPABILITIES,
            forms: true,
          },
          tabs: states,
          icons: [...tabs].flatMap(([tab, { icon }]) => (icon === null ? [] : [{ tab, icon }])),
        };
      }),
    );

    return {
      hello,
      events: told.events.pipe(Stream.interruptWhen(Deferred.await(disconnected))),
      open,
      close,
      ...tabCalls,
      screencast,
      // The person's logins are saved and filled only in the app (decision 0114).
      fillLogin: () => personsOnly,
      takeLogin: () => personsOnly,
      readLogin: () => personsOnly,
      // No person is at it to be asked for a sign-in: the site's request is refused (decision 0162).
      signInAsked: () => personsOnly,
      answerSignIn: () => personsOnly,
      // A bot's fill of a form runs here, through the tab's driver (`tabCalls.fillForm`); the
      // person's addresses are saved and filled only in the app (decision 0144).
      autofill: () => personsOnly,
      confirmCard: () => personsOnly,
      takeForm: () => personsOnly,
      readForm: () => personsOnly,
      // It runs them itself: it is told of none.
      storeExtensions: Stream.fail(
        new BrowserHostError({
          reason: "unsupported",
          detail: "The server's browser runs the extensions the app tells it of.",
        }),
      ),
      // What the person says yes to on bots' cards reaches it through the desktops it follows.
      changeExtensions: () =>
        Effect.fail(
          new BrowserHostError({
            reason: "unsupported",
            detail: "The server's browser runs the extensions the app tells it of.",
          }),
        ),
      extensionCard: () =>
        Effect.fail(
          new BrowserHostError({
            reason: "unsupported",
            detail: "The server's browser runs the extensions the app tells it of.",
          }),
        ),
      readExtensions,
      // Back on, a site takes the extension's default: the server's browser keeps no mode of its
      // own from one start to the next, so what a site had is the server's to remember.
      extensionSite: ({ extension, site, on }) =>
        turnSite({ extension, site, to: on ? { on, mode: null } : { on } }).pipe(Effect.asVoid),
      turnSite,
      // Always under automation, which its pages always say: there is nothing to change.
      automation: ({ tab }) =>
        Effect.suspend(() =>
          tabs.has(tab) ? Effect.void : Effect.fail(new BrowserHostError({ reason: "no-tab" })),
        ),
      readCookies,
      writeCookies,
      readStorage,
      writeStorage,
      clearStorage,
      putFile,
      takeDownload,
      tabCount: Effect.sync(() => tabs.size),
      readPage,
    } satisfies ServerHost;
  });
