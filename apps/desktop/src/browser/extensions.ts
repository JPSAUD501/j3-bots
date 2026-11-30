// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- an extension's icon is read by path into a picture, in Electron's own call.
import * as NodePath from "node:path";
import {
  accessOf,
  actionOf,
  apiPermissionsOf,
  BUNDLED_EXTENSIONS,
  ExtensionManifestJson,
  hostAccessOf,
  localizedManifest,
  optionsPageOf,
  type ExtensionManifest,
  unpackedExtensionIdOf,
} from "@j3-bots/browser/extensions";
import {
  BrowserExtensionId,
  type BrowserStoreExtension,
  MAX_BROWSER_STORE_EXTENSIONS,
} from "@j3-bots/contracts";
import type { DesktopBrowserCommand } from "@j3-bots/desktop-bridge";
import {
  type DesktopExtension,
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
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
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
import {
  askedAnew,
  type Fetched,
  fetchInto,
  storeExtensionOf,
  storeFolder,
} from "./extensionStore.ts";
import { makeKept } from "./kept.ts";
import { BROWSER_PARTITION, extensionLoaded, pageMayGo } from "./policy.ts";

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
 * The APIs Chromium gives extensions that neither Electron 44 nor
 * electron-chrome-extensions 4.10.0 implements, which an extension asking
 * for one finds undefined (verified: each is absent in a loaded extension's
 * worker on Electron 44.10.1).
 */
const MISSING_APIS = new Set([
  "bookmarks",
  "browsingData",
  "debugger",
  "downloads",
  "history",
  "identity",
  "idle",
  "privacy",
  "proxy",
  "sidePanel",
  "tabGroups",
  "userScripts",
]);

/**
 * Where the person's choices are kept: off, pinned, the folders they loaded,
 * and the extensions they added from the Chrome Web Store, with whether
 * Google withdrew one.
 */
const KeptExtensions = Schema.Struct({
  off: Schema.Array(BrowserExtensionId),
  pinned: Schema.Array(BrowserExtensionId),
  unpacked: Schema.Array(Schema.Struct({ id: BrowserExtensionId, path: Schema.String })),
  store: Schema.Array(
    Schema.Struct({ id: BrowserExtensionId, withdrawn: Schema.NullOr(ExtensionWithdrawal) }),
  ).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
});
type KeptExtensions = typeof KeptExtensions.Type;

/** The bundled extensions are on and in the toolbar until the person says otherwise. */
const FIRST: KeptExtensions = {
  off: [],
  pinned: BUNDLED_EXTENSIONS.map((extension) => extension.id),
  unpacked: [],
  store: [],
};

/** How long after the browser starts, and then how often, the store is asked for updates. */
const FIRST_STORE_CHECK = "1 minute";
const STORE_CHECKS = "24 hours";

/** A popup's least and largest size, as Chrome bounds one: 25×25 to 800×600. */
const POPUP_MIN = 25;
const POPUP_MAX = { width: 800, height: 600 };
/** A press on the button whose popup that press just closed closes it, and opens it not again. */
const POPUP_TOGGLE_MS = 400;

/** A row an extension adds to a page's menu, as the app's drawn menu shows it. */
export type ExtensionMenuRow =
  | {
      readonly _tag: "item";
      readonly label: string;
      readonly enabled: boolean;
      readonly run: () => void;
    }
  | { readonly _tag: "note"; readonly label: string }
  | { readonly _tag: "separator" };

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
  ) => ReadonlyArray<ExtensionMenuRow>;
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
  /**
   * The extensions from the Chrome Web Store that run here, now and as they
   * change, with what the person agreed each may use: the server's browser
   * runs them too (decision 0129).
   */
  readonly storeExtensions: Stream.Stream<ReadonlyArray<BrowserStoreExtension>>;
}

/** What is known of an extension: its manifest, read from its folder, and what it came from. */
interface Known {
  readonly id: BrowserExtensionId;
  /** A store extension's changes as Google withdraws it. */
  source: DesktopExtension["source"];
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
  /** The extensions from the store that run here, as the server is told of them. */
  const storeRunning = yield* SubscriptionRef.make<ReadonlyArray<BrowserStoreExtension>>([]);
  /** Something the windows show changed: they hear of it, and the server of what runs from the store. */
  const changed = () => {
    Effect.runSyncWith(context)(SubscriptionRef.set(storeRunning, runningFromStore()));
    options.changed();
  };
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

  /** Reads the extension's manifest from its folder again, in the person's language. */
  const read = Effect.fn("DesktopBrowser.extensions.read")(function* (entry: Known) {
    const manifest = yield* fs
      .readFileString(path.join(entry.folder, "manifest.json"))
      .pipe(Effect.flatMap(Schema.decodeUnknownEffect(ExtensionManifestJson)), Effect.option);
    if (Option.isNone(manifest)) {
      entry.manifest = null;
      entry.failed = `No extension's manifest.json is in ${entry.folder}.`;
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
        onFailure: (failed) => {
          entry.failed = failed;
        },
        onSuccess: () => {
          entry.failed = null;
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
    const layout = (width: number, height: number) => {
      const [areaWidth = 0, areaHeight = 0] = window.getContentSize();
      const w = Math.min(Math.max(width, POPUP_MIN), POPUP_MAX.width, areaWidth);
      const top = Math.round((anchor.y + anchor.height) * zoom);
      const h = Math.min(Math.max(height, POPUP_MIN), POPUP_MAX.height, areaHeight - top);
      // Under its button, its right edge at the button's, as Chrome's: in the window, whatever it takes.
      const right = Math.round((anchor.x + anchor.width) * zoom);
      const x = Math.min(Math.max(0, right - w), Math.max(0, areaWidth - w));
      view.setBounds({ x, y: top, width: w, height: Math.max(h, POPUP_MIN) });
    };
    view.setVisible(false);
    layout(POPUP_MIN, POPUP_MIN);
    window.contentView.addChildView(view);
    contents.on("preferred-size-changed", (_event, size) => {
      layout(size.width, size.height);
      view.setVisible(true);
    });
    contents.once("did-finish-load", () => {
      view.setVisible(true);
      contents.focus();
    });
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
  /** Newer versions of extensions from the store that ask for more, waiting for the person's yes. */
  const updates = new Map<BrowserExtensionId, Fetched>();

  /** What the person is asked about `fetched`, from its own package. */
  const reviewOf = Effect.fn("DesktopBrowser.extensions.reviewOf")(function* (fetched: Fetched) {
    const named = yield* localizedManifest(
      fetched.folder,
      fetched.manifest,
      options.language.i18n().locale,
    );
    const permissions = apiPermissionsOf(fetched.manifest);
    return {
      id: fetched.id,
      name: text(named.name, 256),
      version: text(fetched.manifest.version, 64),
      description: text(named.description, 1024),
      icon: iconOf(fetched.folder, fetched.manifest),
      permissions: permissions.slice(0, 200).map((each) => text(each, 128)),
      hosts: hostAccessOf(fetched.manifest)
        .slice(0, 200)
        .map((each) => text(each, 1024)),
      missing: permissions.filter((each) => MISSING_APIS.has(each)).slice(0, 200),
    } satisfies ExtensionReview;
  });

  /** A store extension's entry, once its folder is in place. */
  const storeEntry = (id: BrowserExtensionId, withdrawn: ExtensionWithdrawal | null): Known => ({
    id,
    source: { _tag: "store", withdrawn, update: null },
    folder: path.join(storeRoot, id),
    manifest: null,
    name: id,
    description: "",
    icon: null,
    failed: null,
  });

  const keepStore = (change: (store: KeptExtensions["store"]) => KeptExtensions["store"]) => {
    const now = kept.get();
    kept.set({ ...now, store: change(now.store) });
  };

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
    const into = path.join(storeRoot, ".review", id);
    const got = yield* fromStore(fetchInto(id, { version: null, into, asker })).pipe(
      Effect.map((got) => (got._tag === "fetched" ? got.fetched : null)),
      Effect.catchTag("StoreFetchFailed", (failed) => Effect.succeed(failed.reason)),
    );
    // Asked from no version, the store never answers that it is current.
    if (got === null || typeof got === "string") {
      const reason = got ?? "unknown";
      adding = { _tag: "failed", reason };
      changed();
      return reason;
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
      yield* fs.remove(fetched.folder, { recursive: true, force: true }).pipe(Effect.ignore);
      return "declined" as const;
    }
    const entry = storeEntry(id, null);
    const placed = yield* fs.remove(entry.folder, { recursive: true, force: true }).pipe(
      Effect.andThen(fs.rename(fetched.folder, entry.folder)),
      Effect.as(true),
      Effect.catch((cause) =>
        Effect.logWarning("An extension from the store could not be put in place", cause).pipe(
          Effect.as(false),
        ),
      ),
    );
    if (!placed) {
      adding = { _tag: "failed", reason: "package" };
      changed();
      return "package" as const;
    }
    known.set(id, entry);
    keepStore((store) => [...store.filter((each) => each.id !== id), { id, withdrawn: null }]);
    const now = kept.get();
    kept.set({ ...now, off: now.off.filter((each) => each !== id) });
    yield* read(entry);
    if (entry.manifest !== null) yield* load(entry);
    changed();
    return "added" as const;
  });

  /** Puts the newer version `fetched` in place of the extension's folder, and runs it if it is on. */
  const applyUpdate = Effect.fn("DesktopBrowser.extensions.applyUpdate")(function* (
    entry: Known,
    fetched: Fetched,
  ) {
    updates.delete(entry.id);
    unload(entry.id);
    const old = `${entry.folder}.old`;
    yield* fs.remove(old, { recursive: true, force: true }).pipe(
      Effect.andThen(fs.rename(entry.folder, old)),
      Effect.andThen(fs.rename(fetched.folder, entry.folder)),
      Effect.andThen(fs.remove(old, { recursive: true, force: true })),
      Effect.catch((cause) =>
        // The old version stays, or comes back, as it was.
        Effect.logWarning("An extension's update could not be put in place", cause).pipe(
          Effect.andThen(fs.exists(entry.folder)),
          Effect.flatMap((there) => (there ? Effect.void : fs.rename(old, entry.folder))),
          Effect.ignore,
        ),
      ),
    );
    yield* read(entry);
    if (entry.manifest !== null && isOn(entry.id) && withdrawalOf(entry) === null)
      yield* load(entry);
  });

  const withdrawalOf = (entry: Known) =>
    entry.source._tag === "store" ? entry.source.withdrawn : null;

  /** Turns `entry` off for good: Google withdrew it from the store. */
  const withdraw = (entry: Known, why: ExtensionWithdrawal) => {
    if (withdrawalOf(entry) === why) return;
    entry.source = { _tag: "store", withdrawn: why, update: null };
    unload(entry.id);
    updates.delete(entry.id);
    keepStore((store) =>
      store.map((each) => (each.id === entry.id ? { ...each, withdrawn: why } : each)),
    );
  };

  /**
   * Asks the store about every extension the person added from it: one
   * Google withdrew is turned off, a newer version that asks for no more is
   * installed, and one that asks for more waits for the person's yes.
   */
  const checkStore = Effect.fn("DesktopBrowser.extensions.checkStore")(function* () {
    // As they are now: the person may add or remove one while the store answers.
    const now = Array.from(known.values());
    for (const entry of now) {
      if (entry.source._tag !== "store" || entry.manifest === null) continue;
      const into = path.join(storeRoot, ".update", entry.id);
      const got = yield* fromStore(
        fetchInto(entry.id, { version: entry.manifest.version, into, asker }),
      ).pipe(Effect.option);
      if (Option.isNone(got)) continue;
      if (got.value._tag === "current") {
        if (got.value.withdrawn !== null) withdraw(entry, got.value.withdrawn);
        continue;
      }
      const { fetched } = got.value;
      const anew = askedAnew(entry.manifest, fetched.manifest);
      if (anew.permissions.length === 0 && anew.hosts.length === 0)
        yield* applyUpdate(entry, fetched);
      else updates.set(entry.id, fetched);
    }
    changed();
  });

  // -------------------------------------------------------------------------
  // The person's choices

  const isOn = (id: BrowserExtensionId) => !kept.get().off.includes(id);

  const setOn = Effect.fn("DesktopBrowser.extensions.setOn")(function* (
    id: BrowserExtensionId,
    on: boolean,
  ) {
    const entry = known.get(id);
    // One Google withdrew from the store stays off.
    if (entry === undefined || (on && withdrawalOf(entry) !== null)) return;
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
    updates.delete(id);
    const now = kept.get();
    kept.set({
      off: now.off.filter((each) => each !== id),
      pinned: now.pinned.filter((each) => each !== id),
      unpacked: now.unpacked.filter((each) => each.id !== id),
      store: now.store.filter((each) => each.id !== id),
    });
    if (entry.source._tag === "store")
      yield* fs.remove(entry.folder, { recursive: true, force: true }).pipe(Effect.ignore);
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
    if (!known.has(added.id)) known.set(added.id, storeEntry(added.id, added.withdrawn));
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
    if (
      unavailable === null &&
      entry.manifest !== null &&
      isOn(entry.id) &&
      withdrawalOf(entry) === null
    )
      yield* load(entry);
  }
  // Updates and withdrawals from the store: a while after the browser starts, then every day.
  if (unavailable === null)
    yield* Effect.sleep(FIRST_STORE_CHECK).pipe(
      Effect.andThen(
        checkStore().pipe(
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

  /**
   * The extensions from the store that run here, on and not withdrawn, with
   * what their version asks for. What does not fit the server's limits is
   * left out, never cut: the server's browser runs only what the person
   * agreed to, and an agreement told in part would read as less.
   */
  const runningFromStore = (): ReadonlyArray<BrowserStoreExtension> =>
    unavailable !== null
      ? []
      : [...known.values()]
          .flatMap((entry) => {
            const { manifest } = entry;
            if (
              entry.source._tag !== "store" ||
              manifest === null ||
              !isOn(entry.id) ||
              withdrawalOf(entry) !== null
            )
              return [];
            const { permissions, hosts } = accessOf(manifest);
            const fits =
              manifest.version.length <= 64 &&
              permissions.length <= 200 &&
              permissions.every((each) => each.length <= 128) &&
              hosts.length <= 200 &&
              hosts.every((each) => each.length <= 1024);
            return fits ? [{ id: entry.id, version: manifest.version, permissions, hosts }] : [];
          })
          .slice(0, MAX_BROWSER_STORE_EXTENSIONS);

  /** The newer version of a store extension that waits for the person's yes, and what it asks for anew. */
  const updateOf = (entry: Known) => {
    const fetched = updates.get(entry.id);
    if (fetched === undefined || entry.manifest === null) return null;
    const anew = askedAnew(entry.manifest, fetched.manifest);
    return {
      version: text(fetched.manifest.version, 64),
      permissions: anew.permissions.slice(0, 200).map((each) => text(each, 128)),
      hosts: anew.hosts.slice(0, 200).map((each) => text(each, 1024)),
      missing: anew.permissions.filter((each) => MISSING_APIS.has(each)).slice(0, 200),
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
        entry.source._tag === "store" ? { ...entry.source, update: updateOf(entry) } : entry.source,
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
      missing: permissions.filter((each) => MISSING_APIS.has(each)).slice(0, 200),
      buttonIcon:
        manifest !== null && actionOf(manifest) !== null && running(entry.id)
          ? `crx://extension-icon/${entry.id}/32/1?partition=${encodeURIComponent(BROWSER_PARTITION)}`
          : null,
    };
  };

  /** Turns an extension's menu items into the drawn menu's flat rows: a submenu's title over its items. */
  const rowsOf = (items: ReadonlyArray<MenuItem>): Array<ExtensionMenuRow> =>
    items.flatMap((item): Array<ExtensionMenuRow> => {
      if (!item.visible) return [];
      if (item.type === "separator") return [{ _tag: "separator" }];
      if (item.submenu !== undefined && item.submenu.items.length > 0)
        return [{ _tag: "note", label: text(item.label, 512) }, ...rowsOf(item.submenu.items)];
      const checked = (item.type === "checkbox" || item.type === "radio") && item.checked;
      return [
        {
          _tag: "item",
          label: text(checked ? `✓ ${item.label}` : item.label, 512),
          enabled: item.enabled,
          run: () => item.click(),
        },
      ];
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
        case "updateExtension": {
          const entry = known.get(asked.extension);
          const fetched = updates.get(asked.extension);
          if (entry === undefined || fetched === undefined) return;
          runFork(Effect.andThen(applyUpdate(entry, fetched), Effect.sync(changed)));
          return;
        }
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
    storeExtensions: SubscriptionRef.changes(storeRunning).pipe(
      Stream.changesWith((before, after) => JSON.stringify(before) === JSON.stringify(after)),
    ),
    addFromStorePage: (id) => Effect.runPromiseWith(context)(add(id)),
    storeStatus: (id) => {
      const entry = known.get(id);
      if (entry === undefined) return "absent";
      if (withdrawalOf(entry) !== null) return "withdrawn";
      return isOn(id) ? "enabled" : "disabled";
    },
  } satisfies BrowserExtensions;
});
