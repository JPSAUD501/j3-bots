// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- an extension's icon is read by path into a picture, in Electron's own call.
import * as NodePath from "node:path";
import {
  actionOf,
  apiPermissionsOf,
  askedBeyond,
  BUNDLED_EXTENSIONS,
  cardOf,
  CHROME_WEB_STORE_PUBLISHER,
  decodeSiteOn,
  decodeSiteTurned,
  ExtensionManifestJson,
  hostAccessOf,
  lacksOf,
  localizedManifest,
  optionsPageOf,
  reviewOf as readReview,
  SiteMode,
  siteSwitchOf,
  storeExtensionOf,
  type SwitchableSite,
  type ExtensionManifest,
  unpackedExtensionIdOf,
} from "@j3-bots/browser/extensions";
import {
  type BrowserExtensionCard,
  type BrowserExtensionChanges,
  BrowserExtensionId,
  BrowserHostError,
  type BrowserHostExtension,
  type BrowserHeldExtension,
  BrowserSiteHost,
  type BrowserStoreExtension,
} from "@j3-bots/contracts";
import type { DesktopBrowserCommand } from "@j3-bots/desktop-bridge";
import {
  type DesktopExtension,
  type ExtensionError,
  type DesktopExtensions,
  type ExtensionAddFailure,
  type ExtensionReview,
  ExtensionWithdrawal,
} from "@j3-bots/desktop-bridge/extensions";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import {
  app,
  type BaseWindow,
  BrowserWindow,
  type ContextMenuParams,
  dialog,
  type MenuItem,
  nativeImage,
  net,
  type Session,
  session as electronSession,
  type WebContents,
  WebContentsView,
} from "electron";
import type { Language } from "../language.ts";
import type { DrawnMenuEntry, DrawnMenuLeaf } from "./drawnMenu.ts";
import { extensionHostOf, type HeardError, makeExtensionErrorBook } from "./extensionErrors.ts";
import { askedAnew, type Fetched, makeStoreExtensions, storeFolder } from "./extensionStore.ts";
import { makeKept } from "./kept.ts";
import { BROWSER_PARTITION, extensionLoaded, pageMayGo } from "./policy.ts";
import { fitPopup } from "./popupFit.ts";

// The extensions of the shared tabs (decision 0129), which
// electron-chrome-extensions 4.10.0 gives the `chrome.*` APIs Electron
// leaves out: the tabs, the toolbar buttons, the context menu. Those that
// came with the app are loaded from where the build put them; one the person
// loads from a folder is read from it again at each start. Each is loaded
// and unloaded as the person turns it on and off, with no restart: what an
// extension keeps stays, under its id, until the person removes it.
//
// Every shared tab is one tab of a single window as the extensions see them,
// the main window's, whichever of the app's windows shows it: the tab in
// front of the person is the active one. A private tab is none of theirs
// (Electron loads no extension in a partition kept in memory).

/** A file of the browser's, beside its other ones in the app's data. */
const EXTENSIONS_FILE = "browser-extensions.json";

/**
 * Where the person's choices are kept: off, pinned, the folders they loaded,
 * and the extensions they added from the Chrome Web Store, with whether
 * Google withdrew one.
 */
/** The most sites kept with the mode they had before a bot turned an extension off for them. */
const MAX_SITES_OFF = 1_000;

const KeptExtensions = Schema.Struct({
  off: Schema.Array(BrowserExtensionId),
  pinned: Schema.Array(BrowserExtensionId),
  unpacked: Schema.Array(Schema.Struct({ id: BrowserExtensionId, path: Schema.String })),
  store: Schema.Array(
    Schema.Struct({ id: BrowserExtensionId, withdrawn: Schema.NullOr(ExtensionWithdrawal) }),
  ).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
  /**
   * The sites a bot turned an extension's own switch off for, with the mode
   * each had then, to turn it back to (decision 0129).
   */
  sitesOff: Schema.Array(
    Schema.Struct({ extension: BrowserExtensionId, site: BrowserSiteHost, mode: SiteMode }),
  )
    .check(Schema.isMaxLength(MAX_SITES_OFF))
    .pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
});
type KeptExtensions = typeof KeptExtensions.Type;

/** The bundled extensions are on and in the toolbar until the person says otherwise. */
const FIRST: KeptExtensions = {
  off: [],
  pinned: BUNDLED_EXTENSIONS.map((extension) => extension.id),
  unpacked: [],
  store: [],
  sitesOff: [],
};

/** How long after the browser starts, and then how often, the store is asked for updates. */
const FIRST_STORE_CHECK = "1 minute";
const STORE_CHECKS = "24 hours";
/** A press on the button whose popup that press just closed closes it, and opens it not again. */
const POPUP_TOGGLE_MS = 400;
/** How long an extension's page, opened to turn its switch for a site, may take to answer. */
const EXTENSION_PAGE = "15 seconds";
/** How long errors coming one after another are told to the windows together. */
const ERRORS_TOLD_EVERY = "1 second";

/** A row an extension adds to a page's menu, as the app's drawn menu shows it. */
export interface BrowserExtensions {
  readonly state: () => DesktopExtensions;
  /** The extensions now run in `tab`'s pages, which they count among their tabs. */
  readonly tabOpened: (contents: WebContents) => void;
  /** The tab the person has in front of them: the extensions' active one. */
  readonly looking: (contents: WebContents | null) => void;
  /** The tab's id as the extensions know it, if they do. */
  readonly tabId: (contents: WebContents) => number | null;
  /** What the extensions add to the menu of a page in `contents`, for `params`. */
  readonly menuRows: (
    contents: WebContents,
    params: ContextMenuParams,
  ) => ReadonlyArray<DrawnMenuEntry>;
  /** Carries out one of the person's extension commands. */
  readonly command: (
    asked: Extract<
      DesktopBrowserCommand,
      {
        readonly _tag:
          | "setExtension"
          | "pinExtension"
          | "loadUnpacked"
          | "reloadExtension"
          | "removeExtension"
          | "clearExtensionErrors"
          | "extensionOptions"
          | "extensionPopup"
          | "addExtension"
          | "answerReview"
          | "updateExtension";
      }
    >,
  ) => void;
  /**
   * The Chrome Web Store's page asks for the extension `id`, as its install
   * button does: the same review as any other, and the person's answer.
   */
  readonly addFromStorePage: (
    id: BrowserExtensionId,
  ) => Promise<"added" | "declined" | ExtensionAddFailure>;
  /** What the store's page is told of `id`: whether it is here, and on. */
  readonly storeStatus: (id: BrowserExtensionId) => "enabled" | "disabled" | "withdrawn" | "absent";
  /** The tab in front changed, or the browser's window went: the popup closes. */
  readonly closePopup: () => void;
  /** The errors `id` reported, the latest first: none for an extension not here. */
  readonly errors: (id: BrowserExtensionId) => ReadonlyArray<ExtensionError>;
  /**
   * The extensions from the Chrome Web Store here, now and as they change,
   * with what the person agreed each may use and whether it runs: the
   * server's browser runs those that run too (decision 0129).
   */
  readonly storeExtensions: Stream.Stream<ReadonlyArray<BrowserHeldExtension>>;
  /**
   * Adds and removes what the person said yes to on bots' cards (decision
   * 0129), as the server asks: an extension is added only within what the
   * person agreed it may use. Answers the ones to add again later, which
   * the store could not give now, and those refused, whose version from the
   * store asks for more than the person agreed to.
   */
  readonly change: (changes: BrowserExtensionChanges) => Effect.Effect<{
    readonly retry: ReadonlyArray<BrowserExtensionId>;
    readonly refused: ReadonlyArray<BrowserExtensionId>;
  }>;
  /**
   * The card of `id`, an extension from the store here, read from its own
   * copy as its review reads one, for a bot's ask to remove it.
   */
  readonly card: (id: BrowserExtensionId) => Effect.Effect<BrowserExtensionCard, BrowserHostError>;
  /** The extensions that run in the shared tabs, and whether each with a switch for a site is on for `site`. */
  readonly read: (input: {
    readonly site: SwitchableSite | null;
  }) => Effect.Effect<ReadonlyArray<BrowserHostExtension>, BrowserHostError>;
  /**
   * Turns `extension`'s own switch for `site`, as its popup would. Back on,
   * the site takes the mode it had when it was turned off here.
   */
  readonly site: (input: {
    readonly extension: BrowserExtensionId;
    readonly site: SwitchableSite;
    readonly on: boolean;
  }) => Effect.Effect<void, BrowserHostError>;
}

/** What an extension came from: a store extension's withdrawal and update are the store's to say. */
type Source =
  | { readonly _tag: "bundled" }
  | { readonly _tag: "unpacked"; readonly path: string }
  | { readonly _tag: "store" };

/** What is known of an extension: its manifest, read from its folder, and what it came from. */
interface Known {
  readonly id: BrowserExtensionId;
  readonly source: Source;
  readonly folder: string;
  manifest: ExtensionManifest | null;
  name: string;
  description: string;
  icon: string | null;
  failed: string | null;
}

/** Whether the extensions can run here: not with Chromium's sandbox off, which their workers need. */
const extensionsUnavailable = (): DesktopExtensions["unavailable"] =>
  app.commandLine.hasSwitch("no-sandbox") ? "no-sandbox" : null;

/** The folder the bundled extensions are in: the build's resources, or the app's own folder in development. */
const bundledExtensionsFolder = () =>
  app.isPackaged
    ? NodePath.join(process.resourcesPath, "bundled-extensions")
    : NodePath.join(app.getAppPath(), "bundled-extensions");

/** An icon of the extension's for its row: the smallest of its own 32 pixels or larger, as a data URL. */
const iconOf = (folder: string, manifest: ExtensionManifest): string | null => {
  const icons = Object.entries(manifest.icons ?? {})
    .map(([size, file]) => ({ size: Number.parseInt(size, 10), file }))
    .filter((icon) => Number.isFinite(icon.size))
    .toSorted((a, b) => a.size - b.size);
  const icon = icons.find((each) => each.size >= 32) ?? icons.at(-1);
  if (icon === undefined) return null;
  const file = NodePath.resolve(folder, icon.file);
  // A file of the extension's own, never one beside its folder.
  if (!file.startsWith(`${NodePath.resolve(folder)}${NodePath.sep}`)) return null;
  const image = nativeImage.createFromPath(file);
  if (image.isEmpty()) return null;
  const url = image.resize({ width: 32, height: 32, quality: "best" }).toDataURL();
  return url.startsWith("data:image/png;base64,") && url.length <= 200_000 ? url : null;
};

const text = (value: string, max: number) => value.slice(0, max);

/** Whether `url` is a page of the extension `id`'s. (A URL of a scheme of its own has no origin to compare.) */
const isPageOf = (id: BrowserExtensionId, url: URL | null): url is URL =>
  url !== null && url.protocol === "chrome-extension:" && url.host === id;

/** The extensions of `options.shared`, for as long as the scope lives. */
export const makeExtensions = Effect.fn("DesktopBrowser.extensions")(function* (options: {
  readonly shared: Session;
  /** The window every shared tab is in, as the extensions see them. */
  readonly window: BaseWindow;
  readonly userData: string;
  readonly language: Language;
  /** Opens `url` in a new tab of the person's, in front of them when `active`. */
  readonly openTab: (url: string, active: boolean) => Promise<WebContents>;
  /**
   * Brings the tab whose page is `contents` in front of the person, unless a
   * bot is driving it: answers whether it is in front.
   */
  readonly bringToFront: (contents: WebContents) => boolean;
  readonly closeTab: (contents: WebContents) => void;
  /** The browser's own window, while it is open: where the popups show. */
  readonly browserWindow: () => BrowserWindow | undefined;
  /** An extension asked to show its popup: the browser's window opens it, as a press of its button does. */
  readonly popupAsked: (extension: BrowserExtensionId) => void;
  readonly changed: () => void;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const context = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
  const runFork = Effect.runForkWith(context);
  const millis = () => Effect.runSyncWith(context)(Clock.currentTimeMillis);
  const unavailable = extensionsUnavailable();
  const kept = yield* makeKept(path.join(options.userData, EXTENSIONS_FILE), KeptExtensions, FIRST);
  const { shared } = options;
  const known = new Map<BrowserExtensionId, Known>();
  const storeRoot = storeFolder(path, options.userData);
  const isOn = (id: BrowserExtensionId) => !kept.get().off.includes(id);
  /** Who asks the store: the tabs' own user agent, and the Chromium their extensions run on. */
  const asker = { userAgent: shared.getUserAgent(), chromiumVersion: process.versions.chrome };
  /** Over Electron's network stack, as the tabs' pages are: the system's proxy and certificates. */
  const netFetch: typeof globalThis.fetch = (input, init) =>
    net.fetch(input instanceof URL ? input.href : input, init);
  const fromStore = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.provideService(FetchHttpClient.Fetch, netFetch),
    );
  const store = yield* makeStoreExtensions({
    root: storeRoot,
    asker,
    publisher: CHROME_WEB_STORE_PUBLISHER,
    kept: {
      get: () => kept.get().store,
      set: (next) => kept.set({ ...kept.get(), store: next }),
    },
    isOn,
    placed: (id) =>
      Effect.suspend(() => {
        const entry = known.get(id);
        if (entry === undefined) return Effect.void;
        return read(entry).pipe(
          Effect.andThen(
            Effect.suspend(() =>
              entry.manifest !== null && unavailable === null && isOn(id)
                ? load(entry)
                : Effect.void,
            ),
          ),
        );
      }),
    stop: (id) => unload(id),
  });
  /** Something the windows show changed: they hear of it, and the server of what runs from the store. */
  const changed = () => {
    store.refresh();
    options.changed();
  };

  // -------------------------------------------------------------------------
  // Errors

  const errors = makeExtensionErrorBook();
  /** Errors were heard since the windows were last told: they are told once for a burst. */
  let errorsUntold = false;
  /** Keeps an error `extension` reported, where `extension` is one of these. */
  const heard = (extension: string | null, error: HeardError) => {
    const id = Schema.decodeUnknownOption(BrowserExtensionId)(extension);
    if (Option.isNone(id) || !known.has(id.value)) return;
    errors.add(id.value, error);
    if (errorsUntold) return;
    errorsUntold = true;
    runFork(
      Effect.sleep(ERRORS_TOLD_EVERY).pipe(
        Effect.andThen(
          Effect.sync(() => {
            errorsUntold = false;
            options.changed();
          }),
        ),
      ),
    );
  };
  /** The extension couldn't load, as `reason` says: it shows on its card, and among its errors. */
  const notLoaded = (entry: Known, reason: string) => {
    entry.failed = reason;
    heard(entry.id, { from: "load", message: reason, source: null, page: null });
  };
  // An extension's service worker: what it logs as an error, and what it throws and leaves
  // uncaught, which Chromium logs as one (verified on Electron 44.10.1, both at level 3). The
  // worker's scope names the extension even where the message names no file of its.
  shared.serviceWorkers.on("console-message", (_event, details) => {
    if (details.level !== 3) return;
    const scope = (() => {
      try {
        return shared.serviceWorkers.getInfoFromVersionID(details.versionId).scope;
      } catch {
        return details.sourceUrl;
      }
    })();
    heard(extensionHostOf(scope), {
      from: "worker",
      message: details.message,
      source:
        details.sourceUrl === "" ? null : { url: details.sourceUrl, line: details.lineNumber },
      page: null,
    });
  });
  /**
   * Hears the errors of an extension's script in `contents`: its popup, a
   * page of its own in a tab, a script it put in a site's page. A script
   * names its extension by its address; the page's own errors are the
   * page's.
   */
  const watchErrors = (contents: WebContents) => {
    contents.on("console-message", (details) => {
      if (details.level !== "error") return;
      heard(extensionHostOf(details.sourceId), {
        from: "page",
        message: details.message,
        source: { url: details.sourceId, line: details.lineNumber },
        page: contents.isDestroyed() ? null : contents.getURL(),
      });
    });
  };

  /** Reads the extension's manifest from its folder again, in the person's language. */
  const read = Effect.fn("DesktopBrowser.extensions.read")(function* (entry: Known) {
    const manifest = yield* fs
      .readFileString(path.join(entry.folder, "manifest.json"))
      .pipe(Effect.flatMap(Schema.decodeUnknownEffect(ExtensionManifestJson)), Effect.option);
    if (Option.isNone(manifest)) {
      entry.manifest = null;
      notLoaded(entry, `No extension's manifest.json is in ${entry.folder}.`);
      return;
    }
    const named = yield* localizedManifest(
      entry.folder,
      manifest.value,
      options.language.i18n().locale,
    );
    entry.manifest = manifest.value;
    entry.name = named.name;
    entry.description = named.description;
    entry.icon = iconOf(entry.folder, manifest.value);
  });

  const running = (id: BrowserExtensionId) => shared.extensions.getExtension(id) !== null;

  /**
   * The id Chromium gives the extension in `folder` as it loads it, read from
   * its manifest before it is: none when the folder holds no manifest this
   * reads.
   */
  const idOfFolder = (folder: string) =>
    fs.readFileString(path.join(folder, "manifest.json")).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(ExtensionManifestJson)),
      Effect.map((manifest) =>
        unpackedExtensionIdOf(folder, manifest, process.platform === "win32"),
      ),
      Effect.option,
    );

  /** Loads the extension, if it is on: answers why it did not load, or null. */
  const load = (entry: Known) =>
    idOfFolder(entry.folder).pipe(
      Effect.flatMap((id) =>
        Option.isNone(id)
          ? Effect.fail(`No extension's manifest.json is in ${entry.folder}.`)
          : id.value === entry.id
            ? Effect.void
            : // A folder whose id is not the one it had, its manifest's key changed under it, is
              // left unloaded: it would take the place of the extension that has that id.
              Effect.fail(`The folder now holds another extension (${id.value}).`),
      ),
      Effect.andThen(
        Effect.tryPromise({
          try: () => shared.extensions.loadExtension(entry.folder, { allowFileAccess: false }),
          catch: (cause) => (cause instanceof Error ? cause.message : String(cause)),
        }),
      ),
      Effect.flatMap((loaded) =>
        loaded.id === entry.id
          ? Effect.void
          : Effect.andThen(
              Effect.sync(() => shared.extensions.removeExtension(loaded.id)),
              Effect.fail(`The folder now holds another extension (${loaded.id}).`),
            ),
      ),
      Effect.match({
        onFailure: (failed) => notLoaded(entry, failed),
        onSuccess: () => {
          entry.failed = null;
          errors.loaded(entry.id);
          extensionLoaded(entry.id, true);
        },
      }),
    );

  const unload = (id: BrowserExtensionId) => {
    closePopups((popup) => popup.extension === id);
    extensionLoaded(id, false);
    if (running(id)) shared.extensions.removeExtension(id);
  };

  // The library, made before any page of the shared tabs, so that each has
  // the extensions' APIs. Imported now that the app is ready: as it is first
  // imported before that, it makes its own `crx:` scheme privileged, and
  // Electron takes that list once (the app's window shows the toolbar's
  // icons by `crx:`, which its policy lets in).
  const { ElectronChromeExtensions } = yield* Effect.promise(
    () => import("electron-chrome-extensions"),
  );
  /**
   * Set while the app tells the library of a tab, or of the tab in front: the
   * library then calls `selectTab` back, as it does when an extension asks for a
   * tab, and that is no extension asking. (It takes the first tab it is told of
   * in a window as the active one, a bot's tab opened behind the person's among them.)
   */
  let telling = false;
  /** The tab the person has in front of them, which the library keeps as the active one. */
  let front: WebContents | null = null;
  /** The shared tabs the library has been told of. */
  const tabs = new WeakSet<WebContents>();
  const asTelling = (tell: () => void) => {
    telling = true;
    try {
      tell();
    } finally {
      telling = false;
    }
  };
  const library =
    unavailable === null
      ? new ElectronChromeExtensions({
          session: shared,
          // Where an extension may take a tab, a window or its popup: where a page may go.
          // Asked by the library before it loads anything (the hook J3's patch adds to it), so
          // a refused address starts no request; a tab's own hold on its navigations stays as a
          // second line.
          isNavigationAllowed: (url) => pageMayGo(url),
          createTab: async (details) => {
            const contents = await options.openTab(details.url ?? "", details.active !== false);
            return [contents, options.window];
          },
          selectTab: (contents) => {
            if (telling || options.bringToFront(contents)) return;
            // A bot's tab, which an extension may not take from it: the person's
            // is the active one again once the library is done with its call.
            queueMicrotask(() => {
              const person = front;
              if (library === null || person === null || !tabs.has(person)) return;
              if (!person.isDestroyed()) asTelling(() => library.selectTab(person));
            });
          },
          removeTab: (contents) => {
            if (!contents.isDestroyed()) options.closeTab(contents);
          },
        })
      : null;
  if (library !== null) ElectronChromeExtensions.handleCRXProtocol(electronSession.defaultSession);
  // The library's own popup, a window of its own, which the app never shows: it makes one for an
  // extension's `chrome.action.openPopup()`, and for a press the toolbar sent while it showed the
  // button without the popup the extension had just set. Closed as it is made, before its page
  // loads; the browser's window opens the popup instead, under its button.
  library?.on("browser-action-popup-created", (made: unknown) => {
    if (typeof made !== "object" || made === null) return;
    const window: unknown = Reflect.get(made, "browserWindow");
    if (window instanceof BrowserWindow && !window.isDestroyed()) window.destroy();
    const extension = Schema.decodeUnknownOption(BrowserExtensionId)(
      Reflect.get(made, "extensionId"),
    );
    if (Option.isSome(extension) && shown?.extension !== extension.value)
      options.popupAsked(extension.value);
  });

  // -------------------------------------------------------------------------
  // Popups

  interface Popup {
    readonly extension: BrowserExtensionId;
    readonly view: WebContentsView;
    readonly window: BrowserWindow;
    /** Closes it with its window, which outlives it: taken off the window as it closes. */
    readonly windowClosed: () => void;
  }
  /** The popup open, one at a time, as Chrome has it. */
  let shown: Popup | null = null;
  let lastClosed: { extension: BrowserExtensionId; at: number } | null = null;

  const closePopup = (popup: Popup, byBlur: boolean) => {
    if (shown !== popup) return;
    shown = null;
    if (byBlur) lastClosed = { extension: popup.extension, at: millis() };
    if (!popup.window.isDestroyed()) {
      popup.window.off("closed", popup.windowClosed);
      popup.window.contentView.removeChildView(popup.view);
    }
    if (!popup.view.webContents.isDestroyed()) popup.view.webContents.close();
  };
  function closePopups(which: (popup: Popup) => boolean) {
    if (shown !== null && which(shown)) closePopup(shown, false);
  }

  /** Opens the popup `url` of `extension` under `anchor`, in the browser's window's page pixels. */
  const openPopup = (
    extension: BrowserExtensionId,
    url: string,
    anchor: {
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
    },
  ) => {
    const window = options.browserWindow();
    if (window === undefined || window.isDestroyed()) return;
    const zoom = window.webContents.getZoomFactor();
    const view = new WebContentsView({
      webPreferences: {
        session: shared,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webviewTag: false,
        enablePreferredSizeMode: true,
      },
    });
    const popup: Popup = {
      extension,
      view,
      window,
      windowClosed: () => closePopup(popup, false),
    };
    shown = popup;
    const contents = view.webContents;
    watchErrors(contents);
    // Where it opens, worked out once: it keeps to its button as its size changes.
    fitPopup(view, {
      right: Math.round((anchor.x + anchor.width) * zoom),
      top: Math.round((anchor.y + anchor.height) * zoom),
      area: () => {
        const [width = 0, height = 0] = window.getContentSize();
        return { width, height };
      },
      shown: () => contents.focus(),
    });
    window.contentView.addChildView(view);
    contents.on("blur", () => closePopup(popup, true));
    contents.on("before-input-event", (event, input) => {
      if (input.type === "keyDown" && input.key === "Escape") {
        event.preventDefault();
        closePopup(popup, false);
      }
    });
    contents.once("destroyed", () => closePopup(popup, false));
    // The popup stays its extension's: a link elsewhere opens as a tab of the person's.
    contents.on("will-navigate", (event, to) => {
      if (isPageOf(extension, URL.parse(to))) return;
      event.preventDefault();
      if (pageMayGo(to)) void options.openTab(to, true).catch(() => undefined);
      closePopup(popup, false);
    });
    contents.setWindowOpenHandler(({ url: to }) => {
      if (pageMayGo(to)) void options.openTab(to, true).catch(() => undefined);
      closePopup(popup, false);
      return { action: "deny" };
    });
    window.once("closed", popup.windowClosed);
    contents.loadURL(url).catch(() => closePopup(popup, false));
  };

  // -------------------------------------------------------------------------
  // From the Chrome Web Store

  /** The extension waiting for the person's yes, and their answer once given. */
  let review: {
    readonly shown: ExtensionReview;
    readonly fetched: Fetched;
    readonly answer: Deferred.Deferred<boolean>;
  } | null = null;
  let adding: DesktopExtensions["adding"] = null;

  /** What the person is asked about `fetched`, from its own package. */
  const reviewOf = (fetched: Fetched) =>
    readReview({
      id: fetched.id,
      folder: fetched.folder,
      manifest: fetched.manifest,
      language: options.language.i18n().locale,
      icon: iconOf(fetched.folder, fetched.manifest),
    });

  /** A store extension's entry, once its folder is in place. */
  const storeEntry = (id: BrowserExtensionId): Known => ({
    id,
    source: { _tag: "store" },
    folder: store.folderOf(id),
    manifest: null,
    name: id,
    description: "",
    icon: null,
    failed: null,
  });

  /**
   * Fetches `id` from the store and asks the person about it. Answers
   * whether it was added, or why it could not be.
   */
  const add = Effect.fn("DesktopBrowser.extensions.add")(function* (id: BrowserExtensionId) {
    if (unavailable !== null) return "declined" as const;
    if (known.has(id)) {
      adding = { _tag: "failed", reason: "installed" };
      changed();
      return "installed" as const;
    }
    // A newer ask takes the place of one still open: the person asked for this one now.
    if (review !== null) yield* Deferred.succeed(review.answer, false);
    adding = { _tag: "fetching" };
    changed();
    const got = yield* fromStore(store.fetch(id)).pipe(
      Effect.catch((reason) => Effect.succeed(reason)),
    );
    if (typeof got === "string") {
      adding = { _tag: "failed", reason: got };
      changed();
      return got;
    }
    const fetched = got;
    const answer = yield* Deferred.make<boolean>();
    review = { shown: yield* reviewOf(fetched), fetched, answer };
    adding = null;
    changed();
    const yes = yield* Deferred.await(answer);
    if (review?.answer === answer) review = null;
    changed();
    if (!yes || known.has(id)) {
      yield* store.discard(fetched);
      return "declined" as const;
    }
    if (!(yield* place(fetched))) {
      adding = { _tag: "failed", reason: "package" };
      changed();
      return "package" as const;
    }
    changed();
    return "added" as const;
  });

  /** Puts `fetched` in place as the person's, on, and runs it: whether it could be. */
  const place = Effect.fn("DesktopBrowser.extensions.place")(function* (fetched: Fetched) {
    const entry = storeEntry(fetched.id);
    if (!(yield* store.adopt(fetched))) return false;
    known.set(fetched.id, entry);
    const now = kept.get();
    kept.set({ ...now, off: now.off.filter((each) => each !== fetched.id) });
    yield* read(entry);
    if (entry.manifest !== null) yield* load(entry);
    return true;
  });

  // -------------------------------------------------------------------------
  // What the person said yes to on a bot's card

  const changing = yield* Semaphore.make(1);

  /**
   * Adds `agreed`, which the person said yes to on a bot's card, if the
   * version the store gives asks for no more than the card showed them:
   * one that asks for more is a question the card never asked, and is
   * refused. `retry` when the store gave nothing now, to try again later.
   */
  const addAgreed = Effect.fn("DesktopBrowser.extensions.addAgreed")(function* (
    agreed: BrowserStoreExtension,
  ) {
    const { id } = agreed;
    if (known.has(id)) return "done" as const;
    const got = yield* fromStore(store.fetch(id)).pipe(
      Effect.catch((reason) => Effect.succeed(reason)),
    );
    if (typeof got === "string") return got === "unreachable" ? "retry" : "done";
    // The person added it themselves meanwhile.
    if (known.has(id)) {
      yield* store.discard(got);
      return "done" as const;
    }
    const beyond = askedBeyond(got.manifest, agreed);
    if (beyond.permissions.length > 0 || beyond.hosts.length > 0) {
      yield* store.discard(got);
      return "refused" as const;
    }
    return (yield* place(got)) ? "done" : "retry";
  });

  const change = Effect.fn("DesktopBrowser.extensions.change")(
    function* (changes: BrowserExtensionChanges) {
      // What the person loaded from a folder, and what came with the app, are theirs to remove.
      for (const id of changes.remove)
        if (known.get(id)?.source._tag === "store") yield* remove(id);
      const retry: Array<BrowserExtensionId> = [];
      const refused: Array<BrowserExtensionId> = [];
      for (const agreed of changes.add) {
        const added = yield* addAgreed(agreed);
        if (added === "retry") retry.push(agreed.id);
        if (added === "refused") refused.push(agreed.id);
      }
      changed();
      return { retry, refused };
    },
    changing.withPermits(1),
    Effect.provideContext(context),
  );

  const card = Effect.fn("DesktopBrowser.extensions.card")(function* (id: BrowserExtensionId) {
    const entry = known.get(id);
    if (entry === undefined || entry.source._tag !== "store" || entry.manifest === null)
      return yield* new BrowserHostError({
        reason: "unsupported",
        detail: "This browser has no such extension from the store.",
      });
    return yield* cardOf({
      id,
      folder: entry.folder,
      manifest: entry.manifest,
      icon: iconOf(entry.folder, entry.manifest),
    }).pipe(
      Effect.mapError(
        () =>
          new BrowserHostError({
            reason: "unsupported",
            detail: "The extension's own copy could not be read.",
          }),
      ),
    );
  }, Effect.provideContext(context));

  // -------------------------------------------------------------------------
  // An extension's own switch for a site

  /** One page at a time. */
  const sitesLock = yield* Semaphore.make(1);
  const notRun = (detail: string) => new BrowserHostError({ reason: "unsupported", detail });

  /**
   * Runs `expression` in the extension `id`'s page `page`, loaded where no
   * one sees it in the shared tabs' session, and closed once it answers.
   */
  const inExtensionPage = (id: BrowserExtensionId, page: string, expression: string) =>
    Effect.tryPromise({
      try: async (): Promise<unknown> => {
        const view = new WebContentsView({
          webPreferences: {
            session: shared,
            sandbox: true,
            contextIsolation: true,
            nodeIntegration: false,
            webviewTag: false,
          },
        });
        const contents = view.webContents;
        // It stays the extension's page, and opens nothing.
        contents.setWindowOpenHandler(() => ({ action: "deny" }));
        contents.on("will-navigate", (event, to) => {
          if (!isPageOf(id, URL.parse(to))) event.preventDefault();
        });
        try {
          await contents.loadURL(`chrome-extension://${id}/${page}`);
          const answer: unknown = await contents.executeJavaScript(expression, true);
          return answer;
        } finally {
          if (!contents.isDestroyed()) contents.close();
        }
      },
      catch: (cause) =>
        new BrowserHostError({
          reason: "page",
          detail: `The extension's page failed: ${String(cause)}`,
        }),
    }).pipe(
      Effect.timeoutOrElse({
        duration: EXTENSION_PAGE,
        orElse: () =>
          Effect.fail(
            new BrowserHostError({
              reason: "timeout",
              detail: "The extension's page did not answer.",
            }),
          ),
      }),
      Effect.retry({ times: 2, schedule: Schedule.spaced("1 second") }),
      sitesLock.withPermits(1),
    );

  const readSites = Effect.fn("DesktopBrowser.extensions.read")(function* ({
    site,
  }: {
    readonly site: SwitchableSite | null;
  }) {
    const runs = [...known.values()].filter((entry) => running(entry.id));
    return yield* Effect.forEach(runs, (entry) =>
      Effect.gen(function* () {
        const switched = siteSwitchOf(entry.id);
        const on =
          site === null || switched === null
            ? null
            : yield* inExtensionPage(entry.id, switched.page, switched.read(site)).pipe(
                Effect.flatMap(decodeSiteOn),
                Effect.mapError(() =>
                  notRun(`${entry.name} did not say whether it is on for ${site}.`),
                ),
              );
        return {
          id: entry.id,
          name: text(entry.name, 256),
          version: text(entry.manifest?.version ?? "", 64),
          source: entry.source._tag,
          site: on,
        } satisfies BrowserHostExtension;
      }),
    );
  });

  const setSite = Effect.fn("DesktopBrowser.extensions.site")(function* (input: {
    readonly extension: BrowserExtensionId;
    readonly site: SwitchableSite;
    readonly on: boolean;
  }) {
    const switched = siteSwitchOf(input.extension);
    if (switched === null || !running(input.extension))
      return yield* notRun(
        "This browser runs no such extension, or it has no switch for one site.",
      );
    const same = (off: KeptExtensions["sitesOff"][number]) =>
      off.extension === input.extension && off.site === input.site;
    const had = kept.get().sitesOff.find(same);
    const turned = yield* inExtensionPage(
      input.extension,
      switched.page,
      switched.turn(input.site, input.on ? { on: true, mode: had?.mode ?? null } : { on: false }),
    ).pipe(
      Effect.flatMap(decodeSiteTurned),
      Effect.mapError(() => notRun("The extension did not take the switch.")),
    );
    if (turned.on !== input.on) return yield* notRun("The extension did not take the switch.");
    const now = kept.get();
    const others = now.sitesOff.filter((off) => !same(off));
    // Turned off again, a site keeps the mode it had the first time.
    const mode = had?.mode ?? turned.before;
    kept.set({
      ...now,
      sitesOff:
        input.on || mode === null
          ? others
          : [...others, { extension: input.extension, site: input.site, mode }].slice(
              -MAX_SITES_OFF,
            ),
    });
  });

  // -------------------------------------------------------------------------
  // The person's choices

  const setOn = Effect.fn("DesktopBrowser.extensions.setOn")(function* (
    id: BrowserExtensionId,
    on: boolean,
  ) {
    const entry = known.get(id);
    // One Google withdrew from the store stays off.
    if (entry === undefined || (on && !store.mayRun(id))) return;
    const now = kept.get();
    kept.set({ ...now, off: on ? now.off.filter((each) => each !== id) : [...now.off, id] });
    if (unavailable !== null) return;
    if (on && !running(id)) yield* load(entry);
    if (!on) unload(id);
  });

  const loadUnpacked = Effect.fn("DesktopBrowser.extensions.loadUnpacked")(function* () {
    if (unavailable !== null) return;
    const window = options.browserWindow();
    const picked = yield* Effect.promise(() =>
      window === undefined
        ? dialog.showOpenDialog({ properties: ["openDirectory"] })
        : dialog.showOpenDialog(window, { properties: ["openDirectory"] }),
    );
    const folder = picked.canceled ? undefined : picked.filePaths[0];
    if (folder === undefined) return;
    const refuse = (message: string) =>
      Effect.promise(() => dialog.showMessageBox({ type: "warning", message, detail: folder }));
    const { t } = options.language.i18n();
    // Its id first: loaded, one whose id another extension here has would take that one's place.
    const id = yield* idOfFolder(folder);
    if (Option.isNone(id)) return yield* refuse(t("desktopBrowser.extensions.loadFailed"));
    const already = known.get(id.value);
    if (already !== undefined)
      return yield* refuse(t("desktopBrowser.extensions.alreadyLoaded", { name: already.name }));
    const loaded = yield* Effect.tryPromise({
      try: () => shared.extensions.loadExtension(folder, { allowFileAccess: false }),
      catch: (cause) => (cause instanceof Error ? cause.message : String(cause)),
    }).pipe(Effect.option);
    if (Option.isNone(loaded) || loaded.value.id !== id.value) {
      if (Option.isSome(loaded)) shared.extensions.removeExtension(loaded.value.id);
      return yield* refuse(t("desktopBrowser.extensions.loadFailed"));
    }
    const entry: Known = {
      id: id.value,
      source: { _tag: "unpacked", path: text(folder, 4096) },
      folder,
      manifest: null,
      name: loaded.value.name,
      description: "",
      icon: null,
      failed: null,
    };
    known.set(id.value, entry);
    extensionLoaded(id.value, true);
    yield* read(entry);
    const now = kept.get();
    kept.set({
      ...now,
      off: now.off.filter((each) => each !== id.value),
      unpacked: [...now.unpacked, { id: id.value, path: folder }],
    });
  });

  const reload = Effect.fn("DesktopBrowser.extensions.reload")(function* (id: BrowserExtensionId) {
    const entry = known.get(id);
    if (entry === undefined || entry.source._tag !== "unpacked" || unavailable !== null) return;
    unload(id);
    yield* read(entry);
    if (entry.manifest !== null && isOn(id)) yield* load(entry);
  });

  /**
   * Removes an extension the person added or loaded, and what it kept here.
   * One from the store goes with its folder; an unpacked one's folder stays
   * as it is.
   */
  const remove = Effect.fn("DesktopBrowser.extensions.remove")(function* (id: BrowserExtensionId) {
    const entry = known.get(id);
    if (entry === undefined || entry.source._tag === "bundled") return;
    unload(id);
    known.delete(id);
    errors.clear(id, null);
    const now = kept.get();
    kept.set({
      off: now.off.filter((each) => each !== id),
      pinned: now.pinned.filter((each) => each !== id),
      unpacked: now.unpacked.filter((each) => each.id !== id),
      store: now.store.filter((each) => each.id !== id),
      sitesOff: now.sitesOff.filter((each) => each.extension !== id),
    });
    if (entry.source._tag === "store") yield* store.forget(id);
    yield* Effect.promise(() =>
      shared.clearStorageData({ origin: `chrome-extension://${id}` }).catch(() => undefined),
    );
    // What Chromium keeps apart from the sites' storage, in the partition's folder, each in a
    // folder named by the extension's id: its `chrome.storage` and the network rules it added
    // (verified on Electron 44.10.1; `Sync Extension Settings` read in Chromium's
    // `extensions/common/constants.h`).
    const storage = shared.storagePath;
    if (storage === null) return;
    for (const store of [
      "Local Extension Settings",
      "Sync Extension Settings",
      "DNR Extension Rules",
    ]) {
      yield* fs
        .remove(path.join(storage, store, id), { recursive: true, force: true })
        .pipe(Effect.ignore);
    }
  });

  const openOptions = (id: BrowserExtensionId) => {
    const entry = known.get(id);
    const page =
      entry?.manifest === null || entry === undefined ? null : optionsPageOf(entry.manifest);
    if (page === null || !running(id)) return;
    const url = new URL(page, `chrome-extension://${id}/`);
    if (!isPageOf(id, url)) return;
    void options.openTab(url.href, true).catch(() => undefined);
  };

  // -------------------------------------------------------------------------
  // As the browser starts

  for (const bundled of BUNDLED_EXTENSIONS) {
    known.set(bundled.id, {
      id: bundled.id,
      source: { _tag: "bundled" },
      folder: NodePath.join(bundledExtensionsFolder(), bundled.id),
      manifest: null,
      name: bundled.name,
      description: "",
      icon: null,
      failed: null,
    });
  }
  for (const added of kept.get().store) {
    if (!known.has(added.id)) known.set(added.id, storeEntry(added.id));
  }
  for (const unpacked of kept.get().unpacked) {
    if (known.has(unpacked.id)) continue;
    known.set(unpacked.id, {
      id: unpacked.id,
      source: { _tag: "unpacked", path: text(unpacked.path, 4096) },
      folder: unpacked.path,
      manifest: null,
      name: NodePath.basename(unpacked.path),
      description: "",
      icon: null,
      failed: null,
    });
  }
  for (const entry of known.values()) {
    yield* read(entry);
    if (unavailable === null && entry.manifest !== null && isOn(entry.id) && store.mayRun(entry.id))
      yield* load(entry);
  }
  // Updates and withdrawals from the store: a while after the browser starts, then every day.
  if (unavailable === null)
    yield* Effect.sleep(FIRST_STORE_CHECK).pipe(
      Effect.andThen(
        fromStore(store.check).pipe(
          Effect.andThen(Effect.sync(changed)),
          Effect.catchCause((cause) =>
            Effect.logWarning("Asking the store for updates failed", cause),
          ),
          Effect.repeat(Schedule.spaced(STORE_CHECKS)),
        ),
      ),
      Effect.forkScoped,
    );
  options.language.onChange(() => {
    runFork(
      Effect.andThen(
        Effect.forEach([...known.values()], read, { discard: true }),
        Effect.sync(changed),
      ),
    );
  });

  // -------------------------------------------------------------------------
  // What the windows ask

  /** The newer version of a store extension that waits for the person's yes, and what it asks for anew. */
  const updateOf = (id: BrowserExtensionId) => {
    const update = store.updateOf(id);
    if (update === null) return null;
    const anew = askedAnew(update.now, update.next);
    return {
      version: text(update.next.version, 64),
      permissions: anew.permissions.slice(0, 200).map((each) => text(each, 128)),
      hosts: anew.hosts.slice(0, 200).map((each) => text(each, 1024)),
      ...lacksOf(anew.permissions, true),
    };
  };

  const describe = (entry: Known): DesktopExtension => {
    const { manifest } = entry;
    const permissions = manifest === null ? [] : apiPermissionsOf(manifest);
    return {
      id: entry.id,
      name: text(entry.name, 256),
      version: text(manifest?.version ?? "", 64),
      description: text(entry.description, 1024),
      source:
        entry.source._tag === "store"
          ? { _tag: "store", withdrawn: store.withdrawalOf(entry.id), update: updateOf(entry.id) }
          : entry.source,
      on: isOn(entry.id),
      running: running(entry.id),
      failed: entry.failed === null ? null : text(entry.failed, 1024),
      pinned: kept.get().pinned.includes(entry.id),
      icon: entry.icon,
      options: manifest !== null && optionsPageOf(manifest) !== null,
      permissions: permissions.slice(0, 200).map((each) => text(each, 128)),
      hosts: (manifest === null ? [] : hostAccessOf(manifest))
        .slice(0, 200)
        .map((each) => text(each, 1024)),
      ...lacksOf(permissions, entry.source._tag === "store"),
      buttonIcon:
        manifest !== null && actionOf(manifest) !== null && running(entry.id)
          ? `crx://extension-icon/${entry.id}/32/1?partition=${encodeURIComponent(BROWSER_PARTITION)}`
          : null,
      errors: errors.count(entry.id),
    };
  };

  /** An extension's menu item as a row of the drawn menu, or none when it is hidden. */
  const leafOf = (item: MenuItem): ReadonlyArray<DrawnMenuLeaf> => {
    if (!item.visible) return [];
    if (item.type === "separator") return [{ _tag: "separator" }];
    // A submenu within a submenu, which the drawn menu has no room beside for: its title over its items.
    if (item.submenu !== undefined && item.submenu.items.length > 0)
      return [
        { _tag: "note", label: text(item.label, 512) },
        ...item.submenu.items.flatMap(leafOf),
      ];
    return [
      {
        _tag: "item",
        label: text(item.label, 512),
        enabled: item.enabled,
        ...(item.type === "checkbox" || item.type === "radio" ? { checked: item.checked } : {}),
        run: () => item.click(),
      },
    ];
  };

  /** Turns an extension's menu items into the drawn menu's rows, its submenus beside them. */
  const rowsOf = (items: ReadonlyArray<MenuItem>): ReadonlyArray<DrawnMenuEntry> =>
    items.flatMap((item): ReadonlyArray<DrawnMenuEntry> => {
      if (!item.visible || item.submenu === undefined || item.submenu.items.length === 0)
        return leafOf(item);
      const rows = item.submenu.items.flatMap(leafOf).slice(0, 32);
      return rows.length === 0 ? [] : [{ _tag: "submenu", label: text(item.label, 512), rows }];
    });

  return {
    state: () => ({
      unavailable,
      extensions: [...known.values()].map(describe),
      review: review?.shown ?? null,
      adding,
    }),
    tabOpened: (contents) => {
      if (library === null || contents.session !== shared || tabs.has(contents)) return;
      tabs.add(contents);
      watchErrors(contents);
      asTelling(() => {
        library.addTab(contents, options.window);
        // Still the person's tab, not the one just added, should the library have taken it.
        if (front !== null && front !== contents && tabs.has(front) && !front.isDestroyed())
          library.selectTab(front);
      });
    },
    looking: (contents) => {
      front = contents;
      if (library === null || contents === null || !tabs.has(contents) || contents.isDestroyed())
        return;
      asTelling(() => library.selectTab(contents));
    },
    tabId: (contents) => (tabs.has(contents) && !contents.isDestroyed() ? contents.id : null),
    menuRows: (contents, params) => {
      if (library === null || !tabs.has(contents)) return [];
      const rows = rowsOf(library.getContextMenuItems(contents, params));
      return rows.length === 0 ? [] : [{ _tag: "separator" }, ...rows];
    },
    command: (asked) => {
      switch (asked._tag) {
        case "setExtension":
          runFork(Effect.andThen(setOn(asked.extension, asked.on), Effect.sync(changed)));
          return;
        case "pinExtension": {
          const now = kept.get();
          const others = now.pinned.filter((each) => each !== asked.extension);
          if (!known.has(asked.extension)) return;
          kept.set({ ...now, pinned: asked.pinned ? [...others, asked.extension] : others });
          changed();
          return;
        }
        case "loadUnpacked":
          runFork(Effect.andThen(loadUnpacked(), Effect.sync(changed)));
          return;
        case "reloadExtension":
          runFork(Effect.andThen(reload(asked.extension), Effect.sync(changed)));
          return;
        case "removeExtension":
          runFork(Effect.andThen(remove(asked.extension), Effect.sync(changed)));
          return;
        case "clearExtensionErrors":
          errors.clear(asked.extension, asked.error);
          options.changed();
          return;
        case "addExtension": {
          const id = storeExtensionOf(asked.from);
          if (id === null) {
            adding = { _tag: "failed", reason: "notStore" };
            changed();
            return;
          }
          runFork(add(id));
          return;
        }
        case "answerReview":
          if (review !== null && review.shown.id === asked.extension)
            runFork(Deferred.succeed(review.answer, asked.add));
          return;
        case "updateExtension":
          runFork(Effect.andThen(store.applyUpdate(asked.extension), Effect.sync(changed)));
          return;
        case "extensionOptions":
          openOptions(asked.extension);
          return;
        case "extensionPopup": {
          const open = shown;
          if (open !== null) closePopup(open, false);
          // The press that closed its popup as it took the keys from it.
          const closedNow =
            lastClosed !== null &&
            lastClosed.extension === asked.extension &&
            millis() - lastClosed.at < POPUP_TOGGLE_MS;
          lastClosed = null;
          if (open?.extension === asked.extension || closedNow) return;
          // The page as the extension named it, by its own folder or whole.
          const url = URL.parse(asked.popup, `chrome-extension://${asked.extension}/`);
          if (!isPageOf(asked.extension, url) || !running(asked.extension)) return;
          openPopup(asked.extension, url.href, asked.anchor);
          return;
        }
      }
    },
    closePopup: () => {
      if (shown !== null) closePopup(shown, false);
    },
    errors: (id) => errors.of(id),
    storeExtensions: store.held,
    change,
    card,
    read: readSites,
    site: setSite,
    addFromStorePage: (id) => Effect.runPromiseWith(context)(add(id)),
    storeStatus: (id) => {
      const entry = known.get(id);
      if (entry === undefined) return "absent";
      if (!store.mayRun(id)) return "withdrawn";
      return isOn(id) ? "enabled" : "disabled";
    },
  } satisfies BrowserExtensions;
});
