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
  ExtensionManifest as ExtensionManifestSchema,
  ExtensionManifestJson,
  hostAccessOf,
  lacksOf,
  localizedManifest,
  manifestReaches,
  optionsPageOf,
  placeWithSites,
  removeWithSites,
  reviewOf as readReview,
  SiteMode,
  siteHas,
  siteOfUrl,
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
  BrowserExtensionSite,
  type BrowserExtensionSiteAccess,
  type BrowserExtensionSites,
  BrowserHostError,
  type BrowserHostExtension,
  type BrowserHeldExtension,
  BrowserSiteHost,
  type BrowserStoreExtension,
  MAX_BROWSER_EXTENSION_SITES,
} from "@j3-bots/contracts";
import type { BrowserWindowId, DesktopBrowserCommand } from "@j3-bots/desktop-bridge";
import {
  acceleratorOf,
  isActionCommand,
  isMediaShortcut,
  manifestCommands,
  type ManifestCommand,
  parseShortcut,
  type ShortcutPlatform,
  shortcutOf,
  shortcutShown,
  shortcutText,
} from "@j3-bots/desktop-bridge/extensionShortcuts";
import type { PressedKey } from "@j3-bots/desktop-bridge";
import {
  type DesktopExtension,
  type ExtensionError,
  type DesktopExtensions,
  type ExtensionButtons,
  type ExtensionAddFailure,
  type ExtensionPanelPlacement,
  type ExtensionPanelStill,
  type ExtensionReview,
  type ExtensionSitesHere,
  ExtensionWithdrawal,
  MAX_COMMANDS,
} from "@j3-bots/desktop-bridge/extensions";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import {
  app,
  BrowserWindow,
  type ContextMenuParams,
  dialog,
  globalShortcut,
  nativeImage,
  net,
  type Session,
  type WebContents,
  WebContentsView,
} from "electron";
import type { Language } from "../language.ts";
import type { DrawnMenuEntry } from "./drawnMenu.ts";
import { extensionHostOf, type HeardError, makeExtensionErrorBook } from "./extensionErrors.ts";
import {
  commandChosen,
  commandScoped,
  commandsForgotten,
  commandsLoaded,
  KeptCommand,
  MAX_KEPT_COMMANDS,
} from "./extensionCommands.ts";
import { askedAnew, type Fetched, makeStoreExtensions, storeFolder } from "./extensionStore.ts";
import { makeKept } from "./kept.ts";
import type { ExtensionHost } from "./extensionApi/loaded.ts";
import { type ExtensionData, makeExtensionRuntime } from "./extensionApi/runtime.ts";
import { installStorageAreas } from "./extensionApi/storage.ts";
import { extensionLoaded, pageMayGo } from "./policy.ts";
import { fitPopup } from "./popupFit.ts";
import { makeSidePanelViews } from "./sidePanelViews.ts";

// The extensions of the shared tabs (decision 0129), with the `chrome.*`
// APIs Electron leaves out from J3 Bots' own runtime (decision 0178,
// `extensionApi/`): the tabs and windows, the toolbar buttons, the context
// menu. Those that came with the app are loaded from where the build put
// them; one the person loads from a folder is read from it again at each
// start. Each is loaded and unloaded as the person turns it on and off, with
// no restart: what an extension keeps stays, under its id, until the person
// removes it. A private tab is none of theirs (Electron loads no extension
// in a partition kept in memory).

/** A file of the browser's, beside its other ones in the app's data. */
const EXTENSIONS_FILE = "browser-extensions.json";
/**
 * Where, in the app's data, each extension the person narrowed the sites of
 * is copied with its manifest narrowed (decision 0180), and each whose
 * content scripts need the storage areas Electron lacks with them first
 * (decision 0181), in a folder named by its id.
 */
const SITES_FOLDER = "browser-extension-sites";

/**
 * The storage areas Electron lacks, as a script that runs first in the
 * world of an extension's content scripts: the function the preload runs
 * in its pages and worker, as its own text.
 */
const STORAGE_PRELUDE = {
  file: "j3-bots-storage-areas.js",
  text: `(${installStorageAreas.toString()})();\n`,
};

/**
 * Where the person's choices are kept: off, pinned, the folders they loaded,
 * and the extensions they added from the Chrome Web Store, with whether
 * Google withdrew one.
 */
/** The most sites kept with the mode they had before a bot turned an extension off for them. */
const MAX_SITES_OFF = 1_000;
/** The most extensions kept on specific sites: as many as the browser shows. */
const MAX_KEPT_SITE_ACCESS = 200;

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
  /** The keys of the extensions' commands (decision 0179), as `extensionCommands.ts` keeps them. */
  commands: Schema.Array(KeptCommand)
    .check(Schema.isMaxLength(MAX_KEPT_COMMANDS))
    .pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
  /** The extensions the person lets on specific sites only, each with its sites (decision 0180). */
  siteAccess: Schema.Array(
    Schema.Struct({
      extension: BrowserExtensionId,
      sites: Schema.Array(BrowserExtensionSite).check(
        Schema.isMaxLength(MAX_BROWSER_EXTENSION_SITES),
      ),
    }),
  )
    .check(Schema.isMaxLength(MAX_KEPT_SITE_ACCESS))
    .pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
  /** The sites the person allows no extension on. */
  blockedSites: Schema.Array(BrowserExtensionSite)
    .check(Schema.isMaxLength(MAX_BROWSER_EXTENSION_SITES))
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
  commands: [],
  siteAccess: [],
  blockedSites: [],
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

/** An extension's command a key runs: `action`, it presses the extension's button. */
export interface ExtensionCommandPressed {
  readonly extension: BrowserExtensionId;
  readonly command: string;
  readonly action: boolean;
}

/**
 * Whether the system gave `accelerator` to the app, for `pressed`: not one
 * another app or the app itself holds. A malformed one throws, which is a no
 * too.
 */
const systemGave = (accelerator: string, pressed: () => void): boolean => {
  try {
    return globalShortcut.register(accelerator, pressed);
  } catch {
    return false;
  }
};

/** The system the extensions' shortcuts are read for. */
const SHORTCUT_PLATFORM: ShortcutPlatform =
  process.platform === "darwin" ? "mac" : process.platform === "win32" ? "windows" : "linux";

/** An extension's commands, as its manifest says them here: none where it says them wrong. */
const commandsOfManifest = (manifest: ExtensionManifest): ReadonlyArray<ManifestCommand> => {
  const read = manifestCommands(manifest, SHORTCUT_PLATFORM);
  return read._tag === "commands" ? read.commands : [];
};

/** Why an extension's commands keep it from loading, in Chrome's words, or null. */
const commandsRefused = (manifest: ExtensionManifest): string | null => {
  const read = manifestCommands(manifest, SHORTCUT_PLATFORM);
  return read._tag === "invalid" ? read.message : null;
};

export interface BrowserExtensions {
  readonly state: () => DesktopExtensions;
  /** The extensions now run in `tab`'s pages, which they count among their tabs. */
  readonly tabOpened: (contents: WebContents) => void;
  /** The browser's tabs or windows changed: the extensions hear what changed. */
  readonly browserChanged: () => void;
  /** The extensions' toolbar buttons, as they show on the tab `tab` (`extensionTab`). */
  readonly buttons: (tab: number) => ExtensionButtons;
  /** The person pressed `extension`'s button, which shows no popup, on the tab `tab`. */
  readonly pressed: (extension: BrowserExtensionId, tab: number) => void;
  /** The tab's id as the extensions know it, if they do. */
  readonly tabId: (contents: WebContents) => number | null;
  /** The extension whose side panel `window` shows beside its tab in front, if any (`chrome.sidePanel`). */
  readonly panel: (window: BrowserWindowId) => BrowserExtensionId | null;
  /** The extensions whose side panel may show on the tab in front of `window`, for the panel's menu. */
  readonly panelChoices: (window: BrowserWindowId) => ReadonlyArray<BrowserExtensionId>;
  /**
   * Draws `window`'s side panel in `electron`, its window, where the window's
   * page laid it out (`null`: not yet), or takes it away once the window is gone.
   */
  readonly drawPanel: (
    window: BrowserWindowId,
    electron: BrowserWindow | undefined,
    placement: ExtensionPanelPlacement | null,
  ) => void;
  /** Shows `extension`'s side panel in `window`, or closes the panel there (`null`), for the person. */
  readonly choosePanel: (window: BrowserWindowId, extension: BrowserExtensionId | null) => void;
  /**
   * The extensions' commands `pressed` runs in the browser (decision 0179):
   * one that presses an extension's button, or one of its own that it
   * listens for. Several only for a media key, which they share.
   */
  readonly commandsOf: (pressed: PressedKey) => ReadonlyArray<ExtensionCommandPressed>;
  /** Runs `extension`'s own command `command`, with the tab `tab` in front (`extensionTab`), or none. */
  readonly runCommand: (extension: BrowserExtensionId, command: string, tab: number | null) => void;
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
          | "updateExtension"
          | "setExtensionShortcut"
          | "setExtensionShortcutScope"
          | "typingExtensionShortcut"
          | "setExtensionSiteAccess"
          | "allowExtensionOnSite"
          | "setBlockedSites";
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
  /**
   * The extensions' site access on the page of the tab `tab` (`extensionTab`),
   * for the extensions menu: none for a tab the extensions do not know.
   */
  readonly sitesHere: (tab: number) => ExtensionSitesHere | null;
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
  /** The browser, as the extensions act on it. */
  readonly host: ExtensionHost;
  /** The person's bookmarks, history and downloads, as the extensions read and change them. */
  readonly data: ExtensionData;
  /** The extensions' preload, as a file's path (`extensionApi/extensionApi.preload.ts`). */
  readonly preload: string;
  readonly userData: string;
  readonly language: Language;
  /** The browser's own window, while it is open: where the popups show. */
  readonly browserWindow: () => BrowserWindow | undefined;
  /**
   * An extension asked to show its popup: the browser's window opens it, as
   * a press of its button does. Answers whether it was asked.
   */
  readonly popupAsked: (extension: BrowserExtensionId) => boolean;
  readonly changed: () => void;
  /** An extension's toolbar button changed: the browser's windows ask for the buttons again. */
  readonly buttonsChanged: () => void;
  /** What a window's side panel shows changed: the windows hear it, and draw it. */
  readonly panelsChanged: () => void;
  /** A still picture of a covered side panel, for `window`'s page. */
  readonly panelStill: (window: BrowserWindow, still: ExtensionPanelStill) => void;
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
  const sitesRoot = path.join(options.userData, SITES_FOLDER);
  /** Where the person lets `id` read and change sites (decision 0180). */
  const accessOf = (id: BrowserExtensionId): BrowserExtensionSiteAccess => {
    const held = kept.get().siteAccess.find((each) => each.extension === id);
    return held === undefined ? { _tag: "all" } : { _tag: "specific", sites: held.sites };
  };
  const sitesOf = (id: BrowserExtensionId): BrowserExtensionSites => ({
    access: accessOf(id),
    blocked: kept.get().blockedSites,
  });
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
    sitesOf,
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
   * The manifest in `folder`, and the id Chromium gives the extension as it
   * loads it, read before it is: none when the folder holds no manifest this
   * reads.
   */
  const folderManifest = (folder: string) =>
    fs.readFileString(path.join(folder, "manifest.json")).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(ExtensionManifestJson)),
      Effect.map((manifest) => ({
        manifest,
        id: unpackedExtensionIdOf(folder, manifest, process.platform === "win32"),
      })),
      Effect.option,
    );

  /**
   * The folder `entry` loads from, with `manifest` in its own: a copy whose
   * manifest asks for no site beyond what the person lets it (decision
   * 0180), and, for an extension with `storage`, whose content scripts run
   * after the storage areas (decision 0181); or its own folder where that
   * changes nothing. Its id comes from its key, so the copy is the same
   * extension. One loaded from a folder with no key loads from there: its id
   * is its folder's.
   */
  const folderToLoad = (entry: Known, manifest: ExtensionManifest) =>
    entry.source._tag === "unpacked" && manifest.key === undefined
      ? Effect.succeed(entry.folder)
      : placeWithSites({
          source: entry.folder,
          target: path.join(sitesRoot, entry.id),
          sites: sitesOf(entry.id),
          // A folder the person loaded may change under it; the others change only with a version.
          fresh: entry.source._tag === "unpacked",
          ...([...(manifest.permissions ?? []), ...(manifest.optional_permissions ?? [])].includes(
            "storage",
          )
            ? { prelude: STORAGE_PRELUDE }
            : {}),
        }).pipe(
          Effect.provideContext(context),
          Effect.mapError(
            () => "Its copy for the sites the person lets it reach could not be made.",
          ),
        );

  /** Loads the extension, if it is on: answers why it did not load, or null. */
  const load = (entry: Known) =>
    folderManifest(entry.folder).pipe(
      Effect.flatMap((read) => {
        if (Option.isNone(read))
          return Effect.fail(`No extension's manifest.json is in ${entry.folder}.`);
        // A folder whose id is not the one it had, its manifest's key changed under it, is left
        // unloaded: it would take the place of the extension that has that id.
        if (read.value.id !== entry.id)
          return Effect.fail(`The folder now holds another extension (${read.value.id}).`);
        // Commands Chrome would refuse keep it from loading, as Chrome's own refusal does.
        const refused = commandsRefused(read.value.manifest);
        return refused === null ? Effect.succeed(read.value.manifest) : Effect.fail(refused);
      }),
      Effect.flatMap((manifest) => folderToLoad(entry, manifest)),
      Effect.flatMap((folder) =>
        Effect.tryPromise({
          try: () => shared.extensions.loadExtension(folder, { allowFileAccess: false }),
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
          commandsLoadedFor(entry);
        },
      }),
    );

  const unload = (id: BrowserExtensionId) => {
    closePopups((popup) => popup.extension === id);
    extensionLoaded(id, false);
    if (running(id)) shared.extensions.removeExtension(id);
    syncGlobalShortcuts();
  };

  // -------------------------------------------------------------------------
  // The keys of the extensions' commands (decision 0179)

  /** While the person types a shortcut, none works: the keys are their page's. */
  let typingShortcut = false;
  /** The global shortcuts the system gave the extensions' commands, by their accelerator. */
  const globals = new Map<string, Omit<ExtensionCommandPressed, "action">>();
  const isGlobal = (extension: BrowserExtensionId, command: string) =>
    [...globals.values()].some((each) => each.extension === extension && each.command === command);
  /** The commands, with keys, of the extensions that run, as their manifests have them now. */
  const keyedCommands = () =>
    kept.get().commands.filter((each) => {
      const manifest = known.get(each.extension)?.manifest ?? null;
      return (
        each.shortcut !== null &&
        manifest !== null &&
        running(each.extension) &&
        commandsOfManifest(manifest).some((command) => command.name === each.command)
      );
    });
  /**
   * Has the system give each global command of an extension that runs its
   * keys, and take back those it no longer has. Keys the system or another
   * app holds stay the browser's alone.
   */
  const syncGlobalShortcuts = () => {
    const wanted = new Map<string, Omit<ExtensionCommandPressed, "action">>();
    if (!typingShortcut)
      for (const each of keyedCommands()) {
        if (!each.global || each.shortcut === null || isActionCommand(each.command)) continue;
        const shortcut = parseShortcut(each.shortcut, SHORTCUT_PLATFORM, true);
        if (typeof shortcut === "string") continue;
        wanted.set(acceleratorOf(shortcut), { extension: each.extension, command: each.command });
      }
    for (const [accelerator, held] of globals) {
      const next = wanted.get(accelerator);
      if (next?.extension === held.extension && next.command === held.command) {
        wanted.delete(accelerator);
        continue;
      }
      globalShortcut.unregister(accelerator);
      globals.delete(accelerator);
    }
    for (const [accelerator, target] of wanted) {
      if (systemGave(accelerator, () => runCommand(target.extension, target.command, null)))
        globals.set(accelerator, target);
    }
  };
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      for (const accelerator of globals.keys()) globalShortcut.unregister(accelerator);
      globals.clear();
    }),
  );
  const setCommands = (next: ReadonlyArray<KeptCommand>) => {
    kept.set({ ...kept.get(), commands: next.slice(-MAX_KEPT_COMMANDS) });
    syncGlobalShortcuts();
  };
  /** The extension loaded: its commands take their keys, as Chrome gives them as it installs or updates one. */
  const commandsLoadedFor = (entry: Known) => {
    if (entry.manifest === null) return;
    setCommands(
      commandsLoaded(
        kept.get().commands,
        entry.id,
        commandsOfManifest(entry.manifest),
        SHORTCUT_PLATFORM,
      ),
    );
  };
  /** Its own command, which its worker or a page of its hears (`commands.onCommand`), with the tab in front. */
  const runCommand = (extension: BrowserExtensionId, command: string, tab: number | null) => {
    const keys = kept
      .get()
      .commands.find((each) => each.extension === extension && each.command === command)?.shortcut;
    const shortcut =
      keys === null || keys === undefined ? null : parseShortcut(keys, SHORTCUT_PLATFORM, true);
    const media = shortcut !== null && typeof shortcut !== "string" && isMediaShortcut(shortcut);
    runtime?.commandPressed(extension, command, tab, !media);
  };

  // The extensions' APIs (decision 0178), made before any page of the shared tabs, so that each
  // has them.
  const runtime =
    unavailable === null
      ? makeExtensionRuntime({
          shared,
          host: options.host,
          data: options.data,
          preload: options.preload,
          userData: options.userData,
          popupAsked: options.popupAsked,
          buttonsChanged: options.buttonsChanged,
          panelsChanged: options.panelsChanged,
          commandsOf: (id) => {
            const manifest = known.get(id)?.manifest ?? null;
            if (manifest === null) return [];
            const held = kept.get().commands;
            return commandsOfManifest(manifest).map((command) => {
              const shortcut =
                held.find((each) => each.extension === id && each.command === command.name)
                  ?.shortcut ?? null;
              const parsed =
                shortcut === null ? null : parseShortcut(shortcut, SHORTCUT_PLATFORM, true);
              return {
                name: command.name,
                description: command.description,
                shortcut:
                  parsed === null || typeof parsed === "string"
                    ? ""
                    : shortcutShown(parsed, SHORTCUT_PLATFORM),
              };
            });
          },
          blocked: () => kept.get().blockedSites,
          refused: (extension, from, message) =>
            heard(extension, { from, message, source: null, page: null }),
          logError: (message, cause) => runFork(Effect.logError(message, cause)),
        })
      : null;
  /** Opens `url`, an extension's page or one its popup led to, in a new tab in front of the person. */
  const openTab = (url: string) =>
    void options.host
      .openTab({ url, active: true, window: null, index: null })
      .catch(() => undefined);

  /** The side panels' pages, beside the tabs (`chrome.sidePanel`). */
  const panelViews = makeSidePanelViews({
    shared,
    ownPage: (extension, url) => isPageOf(extension, URL.parse(url)),
    openTab: (url) => {
      if (pageMayGo(url)) openTab(url);
    },
    still: options.panelStill,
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
      if (pageMayGo(to)) openTab(to);
      closePopup(popup, false);
    });
    contents.setWindowOpenHandler(({ url: to }) => {
      if (pageMayGo(to)) openTab(to);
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
  // Site access (decision 0180)

  const decodeManifest = Schema.decodeUnknownOption(ExtensionManifestSchema);
  /** Whether `entry`'s site access cannot change: loaded from a folder with no key, its id is the folder's. */
  const sitesFixed = (entry: Known) =>
    entry.source._tag === "unpacked" && entry.manifest !== null && entry.manifest.key === undefined;
  /** Whether `id`, as it is loaded now, can read and change the page at `url`. */
  const reachesNow = (id: BrowserExtensionId, url: string) => {
    const manifest = decodeManifest(shared.extensions.getExtension(id)?.manifest);
    return Option.isSome(manifest) && manifestReaches(manifest.value, url);
  };
  /** The tabs, by their page's id, whose page loaded before site access changed for it, until it loads again. */
  const reloadToApply = new Set<number>();
  /** One change applied at a time. */
  const applying = yield* Semaphore.make(1);

  /**
   * Loads each of `ids` that runs again, with its id, so the sites it may
   * reach are those the person now lets it, as Chrome reloads an extension
   * to apply site access. A page that one reaches now and did not, or did
   * and does not, keeps what it had until it loads again, which the
   * extensions menu offers.
   */
  const applySites = Effect.fn("DesktopBrowser.extensions.applySites")(function* (
    ids: ReadonlyArray<BrowserExtensionId>,
  ) {
    if (unavailable !== null) return;
    const again = ids.flatMap((id) => {
      const entry = known.get(id);
      return entry !== undefined && running(id) && !sitesFixed(entry) ? [entry] : [];
    });
    const pages = options.host
      .tabs()
      .flatMap(({ page }) => (page._tag === "awake" ? [page.contents] : []))
      .filter((contents) => !contents.isDestroyed());
    const reach = () =>
      new Map(
        pages.map((contents) => {
          const url = contents.getURL();
          return [contents.id, again.map((entry) => reachesNow(entry.id, url)).join()] as const;
        }),
      );
    const before = reach();
    for (const entry of again) {
      unload(entry.id);
      yield* load(entry);
    }
    const after = reach();
    for (const [page, was] of before) if (after.get(page) !== was) reloadToApply.add(page);
    options.buttonsChanged();
  }, applying.withPermits(1));

  /** Keeps `access` as where the person lets `id` read and change sites. */
  const setAccess = (id: BrowserExtensionId, access: BrowserExtensionSiteAccess) => {
    const now = kept.get();
    const others = now.siteAccess.filter((each) => each.extension !== id);
    kept.set({
      ...now,
      siteAccess:
        access._tag === "all"
          ? others
          : [...others, { extension: id, sites: [...new Set(access.sites)] }].slice(
              -MAX_KEPT_SITE_ACCESS,
            ),
    });
  };
  /** Sets `id`'s site access as `access`, where it may change, and loads it again with it. */
  const changeAccess = (id: BrowserExtensionId, access: BrowserExtensionSiteAccess) => {
    const entry = known.get(id);
    if (entry === undefined || sitesFixed(entry)) return;
    setAccess(id, access);
    runFork(Effect.andThen(applySites([id]), Effect.sync(changed)));
  };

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
    const refuse = (message: string, why?: string) =>
      Effect.promise(() =>
        dialog.showMessageBox({
          type: "warning",
          message,
          detail: why === undefined ? folder : `${why}\n\n${folder}`,
        }),
      );
    const { t } = options.language.i18n();
    // Its id first: loaded, one whose id another extension here has would take that one's place.
    const inFolder = yield* folderManifest(folder);
    if (Option.isNone(inFolder)) return yield* refuse(t("desktopBrowser.extensions.loadFailed"));
    const { id } = inFolder.value;
    // Commands Chrome would refuse, refused as Chrome refuses them: in its words.
    const refused = commandsRefused(inFolder.value.manifest);
    if (refused !== null) return yield* refuse(t("desktopBrowser.extensions.loadFailed"), refused);
    const already = known.get(id);
    if (already !== undefined)
      return yield* refuse(t("desktopBrowser.extensions.alreadyLoaded", { name: already.name }));
    const entry: Known = {
      id,
      source: { _tag: "unpacked", path: text(folder, 4096) },
      folder,
      manifest: null,
      name: inFolder.value.manifest.name,
      description: "",
      icon: null,
      failed: null,
    };
    // From where every other load takes it: a copy, for the person's sites and the storage
    // areas its content scripts need (decisions 0180 and 0181), or its own folder.
    const placed = yield* folderToLoad(entry, inFolder.value.manifest).pipe(Effect.result);
    if (Result.isFailure(placed))
      return yield* refuse(t("desktopBrowser.extensions.loadFailed"), placed.failure);
    const loaded = yield* Effect.tryPromise({
      try: () => shared.extensions.loadExtension(placed.success, { allowFileAccess: false }),
      catch: (cause) => (cause instanceof Error ? cause.message : String(cause)),
    }).pipe(Effect.option);
    if (Option.isNone(loaded) || loaded.value.id !== id) {
      if (Option.isSome(loaded)) shared.extensions.removeExtension(loaded.value.id);
      return yield* refuse(t("desktopBrowser.extensions.loadFailed"));
    }
    entry.name = loaded.value.name;
    known.set(id, entry);
    extensionLoaded(id, true);
    yield* read(entry);
    commandsLoadedFor(entry);
    const now = kept.get();
    kept.set({
      ...now,
      off: now.off.filter((each) => each !== id),
      unpacked: [...now.unpacked, { id, path: folder }],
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
      commands: commandsForgotten(now.commands, id),
      siteAccess: now.siteAccess.filter((each) => each.extension !== id),
      blockedSites: now.blockedSites,
    });
    yield* removeWithSites(path.join(sitesRoot, id)).pipe(Effect.ignore);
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
    openTab(url.href);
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
  // The copies of extensions no longer here go.
  for (const name of yield* fs.readDirectory(sitesRoot).pipe(Effect.orElseSucceed(() => []))) {
    const id = Schema.decodeUnknownOption(BrowserExtensionId)(name.split(".")[0]);
    if (Option.isNone(id) || !known.has(id.value))
      yield* fs
        .remove(path.join(sitesRoot, name), { recursive: true, force: true })
        .pipe(Effect.ignore);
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
      button: manifest !== null && actionOf(manifest) !== null && running(entry.id),
      errors: errors.count(entry.id),
      commands: (manifest === null ? [] : commandsOfManifest(manifest))
        .slice(0, MAX_COMMANDS)
        .map((command) => {
          const held = kept
            .get()
            .commands.find((each) => each.extension === entry.id && each.command === command.name);
          return {
            name: text(command.name, 256),
            description: text(command.description, 1024),
            shortcut: held?.shortcut ?? null,
            global: held?.global ?? command.global,
            action: isActionCommand(command.name),
          };
        }),
      siteAccess: accessOf(entry.id),
      siteAccessFixed: sitesFixed(entry),
    };
  };

  return {
    state: () => ({
      unavailable,
      extensions: [...known.values()].map(describe),
      review: review?.shown ?? null,
      adding,
      blockedSites: kept.get().blockedSites,
    }),
    tabOpened: (contents) => {
      if (contents.session !== shared) return;
      watchErrors(contents);
      // Loaded again, the page takes the site access it waited for.
      const { id } = contents;
      contents.on("did-start-navigation", (details) => {
        if (details.isMainFrame && !details.isSameDocument && reloadToApply.delete(id))
          options.buttonsChanged();
      });
      contents.once("destroyed", () => reloadToApply.delete(id));
      runtime?.tabOpened(contents);
    },
    browserChanged: () => runtime?.changed(),
    buttons: (tab) => runtime?.buttons(tab) ?? [],
    pressed: (extension, tab) => runtime?.pressed(extension, tab),
    tabId: (contents) =>
      contents.session === shared && !contents.isDestroyed() ? contents.id : null,
    panel: (window) => runtime?.panel(window)?.extension.id ?? null,
    panelChoices: (window) => runtime?.panelChoices(window) ?? [],
    drawPanel: (window, electron, placement) => {
      if (electron === undefined) panelViews.closed(window);
      else
        panelViews.draw(window, {
          window: electron,
          shown: runtime?.panel(window) ?? null,
          placement,
        });
    },
    choosePanel: (window, extension) => runtime?.choosePanel(window, extension),
    commandsOf: (pressed) => {
      if (typingShortcut || runtime === null) return [];
      const shortcut = shortcutOf(pressed, SHORTCUT_PLATFORM);
      if (shortcut === null) return [];
      const text = shortcutText(shortcut);
      return keyedCommands().flatMap((each) => {
        // A global one the system holds comes from there, with the browser in front too.
        if (each.shortcut !== text || (each.global && isGlobal(each.extension, each.command)))
          return [];
        const action = isActionCommand(each.command);
        // One of its own runs only for an extension that listens for it, as in Chrome: the key
        // stays the page's otherwise.
        return action || runtime.listensForCommands(each.extension)
          ? [{ extension: each.extension, command: each.command, action }]
          : [];
      });
    },
    runCommand,
    menuRows: (contents, params) => runtime?.menuRows(contents, params) ?? [],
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
        case "setExtensionShortcut": {
          const next = commandChosen(
            kept.get().commands,
            asked.extension,
            asked.command,
            asked.shortcut,
            SHORTCUT_PLATFORM,
          );
          if (typeof next === "string") return;
          setCommands(next);
          changed();
          return;
        }
        case "setExtensionShortcutScope":
          setCommands(
            commandScoped(kept.get().commands, asked.extension, asked.command, asked.global),
          );
          changed();
          return;
        case "typingExtensionShortcut":
          typingShortcut = asked.typing;
          syncGlobalShortcuts();
          return;
        case "setExtensionSiteAccess":
          changeAccess(asked.extension, asked.access);
          return;
        case "allowExtensionOnSite": {
          // As Chrome's "On <site>": from every site to this one, or this one among the others.
          const now = accessOf(asked.extension);
          changeAccess(asked.extension, {
            _tag: "specific",
            sites:
              now._tag === "all"
                ? [asked.site]
                : [...now.sites, asked.site].slice(-MAX_BROWSER_EXTENSION_SITES),
          });
          return;
        }
        case "setBlockedSites": {
          kept.set({ ...kept.get(), blockedSites: [...new Set(asked.sites)] });
          runFork(Effect.andThen(applySites([...known.keys()]), Effect.sync(changed)));
          return;
        }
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
          runtime?.popupOpened(asked.extension);
          openPopup(asked.extension, url.href, asked.anchor);
          return;
        }
      }
    },
    sitesHere: (tab) => {
      if (runtime === null) return null;
      const page = options.host.tabs().find((each) => each.id === tab)?.page;
      if (page?._tag !== "awake" || page.contents.isDestroyed()) return null;
      const url = page.contents.getURL();
      return {
        site: siteOfUrl(url),
        reload: reloadToApply.has(tab),
        extensions: [...known.values()]
          .filter((entry) => running(entry.id))
          .slice(0, 200)
          .map((entry) => {
            const access = accessOf(entry.id);
            return {
              extension: entry.id,
              reaches: reachesNow(entry.id, url),
              allowed:
                access._tag === "all"
                  ? ("all" as const)
                  : access.sites.some((site) => siteHas(site, url))
                    ? ("site" as const)
                    : ("no" as const),
            };
          }),
      };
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
