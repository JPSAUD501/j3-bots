// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  BrowserHostError,
  BrowserTabRef,
  HTTP_PATHS,
  type Language as Locale,
  MAX_ATTACHMENT_SIZE,
  MAX_PAGE_TITLE_LENGTH,
  type ServerOrigin,
} from "@j3-bots/contracts";
import {
  type AskedImage,
  BrowserAsk,
  type BrowserAskable,
  type AskedAbout,
  BrowserDragOver,
  BrowserLastBot,
  BrowserLink,
  MAX_ASKED_ADDRESS,
  MAX_ASKED_SELECTION,
  BrowserSpelling,
  type BrowserPlace,
  BrowserPlacement,
  BrowserPresence,
  BrowserShortcut,
  BrowserStill,
  BrowserSuggestion,
  BrowserFound,
  BrowserContextMenu,
  type BrowserMenuRow,
  BrowserSuggestRequest,
  type BrowserVisitor,
  BrowserHistoryPage,
  BrowserHistoryRequest,
  browserShortcutOf,
  shortcutTakesTheKeys,
  DesktopBrowserCommand,
  type DesktopBrowserTab,
  DesktopBrowserState,
  DesktopDownload,
  IPC_CHANNELS,
  CONTROLS_ROW,
} from "@j3-bots/desktop-bridge";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FiberHandle from "effect/FiberHandle";
import * as FiberMap from "effect/FiberMap";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Stream from "effect/Stream";
import {
  app,
  BrowserWindow,
  clipboard,
  type ContextMenuParams,
  dialog,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  ipcMain,
  type NativeImage,
  type Rectangle,
  type Session,
  session as electronSession,
  type WebContents,
} from "electron";
import { electronFetch } from "../electronFetch.ts";
import { onWayland } from "../displayServer.ts";
import type { Language } from "../language.ts";
import { DesktopSettings } from "../settings.ts";
import { BROWSER_NAME, markBrowserWindow } from "../browserLaunch.ts";
import { opensMenuFromKeys, windowWithControls } from "../windowControls.ts";
import { searchFor } from "./address.ts";
import { type Download, makeCommand, zoomPage } from "./commands.ts";
import { type MenuAsked, type PageAction, type PageMenuItem, pageMenu } from "./contextMenu.ts";
import { savedName } from "./files.ts";
import { HISTORY_FILE, HISTORY_FILE_OF_016, historyPage, suggestionsFor } from "./history.ts";
import { makeHistoryStore } from "./historyStore.ts";
import { serveImport } from "./import/importer.ts";
import { makeKept } from "./kept.ts";
import { type DesktopBrowser, type LocalBrowserEvent, makeDesktopBrowser } from "./host.ts";
import { linkToServer } from "./link.ts";
import { makePagePermissions } from "./pagePermissions.ts";
import { makePlaces } from "./places.ts";
import { BROWSER_PARTITION } from "./policy.ts";
import { type BrowserSession, makeSessionStore, SESSION_TABS_KEPT } from "./sessionStore.ts";
import { tabMenuOf } from "./tabMenu.ts";
import { makeSiteBook } from "./siteStore.ts";
import { makeZoomStore } from "./zoomStore.ts";

// The desktop's browser in the app: it serves the server the main window's
// page is signed in to, and the app's windows show its tabs, beside the
// conversation in the main window or in the browser's own window. Each tab
// is in one place at a time; each place shows one tab in front, drawn as a
// view over the page where the page says, or as a still picture while the
// page lies over it.

const decodeLink = Schema.decodeUnknownOption(BrowserLink);
const decodeRef = Schema.decodeUnknownOption(BrowserTabRef);
const decodeCommand = Schema.decodeUnknownOption(DesktopBrowserCommand);
const decodePlacement = Schema.decodeUnknownOption(BrowserPlacement);
const decodeSuggest = Schema.decodeUnknownOption(BrowserSuggestRequest);
const decodeHistoryRequest = Schema.decodeUnknownOption(BrowserHistoryRequest);
const encodeHistoryPage = Schema.encodeSync(BrowserHistoryPage);
const decodePresence = Schema.decodeUnknownOption(BrowserPresence);
const encodeState = Schema.encodeSync(DesktopBrowserState);
const encodeStill = Schema.encodeSync(BrowserStill);
const encodeFound = Schema.encodeSync(BrowserFound);
/** A menu as the window's page takes it, checked first: one it would refuse is drawn nowhere. */
const checkMenu = Schema.decodeUnknownOption(BrowserContextMenu);
const encodeMenu = Schema.encodeSync(BrowserContextMenu);
const encodeShortcut = Schema.encodeSync(BrowserShortcut);
const encodeDragOver = Schema.encodeSync(BrowserDragOver);
const encodeSuggestions = Schema.encodeSync(Schema.Array(BrowserSuggestion));
const decodeLastBot = Schema.decodeUnknownOption(BrowserLastBot);
const decodeSpelling = Schema.decodeUnknownOption(BrowserSpelling);
const encodeSpelling = Schema.encodeSync(BrowserSpelling);
/** An ask as the main window's page takes it, checked first: an address too long for it is none. */
const checkAsk = Schema.decodeUnknownOption(BrowserAsk);
const encodeAsk = Schema.encodeSync(BrowserAsk);

/** The spell checker's dictionary for each language the app shows. */
const DICTIONARIES: Readonly<Record<Locale, string>> = { en: "en-US", "pt-BR": "pt-BR" };

/** How long the page's session may take to fetch an image the person asks about. */
const IMAGE_FETCH_MS = 10_000;

/** An image's file extension by its type, for a name with none. */
const IMAGE_EXTENSIONS: Readonly<Record<string, string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/avif": "avif",
  "image/svg+xml": "svg",
  "image/bmp": "bmp",
};

/** The body of `response`, or none once it passes `most` bytes: it stops reading there. */
const readAtMost = async (response: Response, most: number): Promise<Uint8Array | null> => {
  const reader = response.body?.getReader();
  if (reader === undefined) return null;
  const chunks: Array<Uint8Array> = [];
  let length = 0;
  for (let read = await reader.read(); !read.done; read = await reader.read()) {
    length += read.value.length;
    if (length > most) {
      await reader.cancel();
      return null;
    }
    chunks.push(read.value);
  }
  const bytes = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  return bytes;
};

/** A name for the image at `url` of `type`: its file's, from a site's address, else "image". */
const imageName = (url: string, type: string): string => {
  const parsed = URL.parse(url);
  const last =
    parsed !== null && (parsed.protocol === "http:" || parsed.protocol === "https:")
      ? (parsed.pathname.split("/").at(-1) ?? "")
      : "";
  let decoded = last;
  try {
    decoded = decodeURIComponent(last);
  } catch {
    // A malformed escape: the name as the address has it.
  }
  const given = savedName(decoded.slice(0, 120));
  const extension = IMAGE_EXTENSIONS[type];
  return given === "download" || (extension !== undefined && !given.includes("."))
    ? `${given === "download" ? "image" : given}.${extension ?? "img"}`
    : given;
};

/**
 * The image at `url` as the page's own session fetches it, signed in as the
 * page is; none when it is no image, past a file's size, or cannot be had.
 */
const fetchImage = async (session: Session, url: string): Promise<AskedImage | null> => {
  try {
    const response = await session.fetch(url, { signal: AbortSignal.timeout(IMAGE_FETCH_MS) });
    const type = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ?? "";
    const length = Number(response.headers.get("content-length") ?? "0");
    if (!response.ok || !type.startsWith("image/") || length > MAX_ATTACHMENT_SIZE) {
      await response.body?.cancel();
      return null;
    }
    const bytes = await readAtMost(response, MAX_ATTACHMENT_SIZE);
    if (bytes === null || bytes.length === 0) return null;
    return { name: imageName(url, type), type, bytes };
  } catch {
    // Refused, timed out or cut short: the bot is asked with the image's address instead.
    return null;
  }
};

/** How many downloads the list keeps. */
const DOWNLOADS_KEPT = 20;
/** How wide a tab's kept picture is, for its preview in the strip: twice the preview's own width. */
const PREVIEW_WIDTH = 480;
/** How long a page shown in front settles after it loads before its picture is kept. */
const PREVIEW_SETTLE_MS = 500;

/** Whether `point`, in screen coordinates, lies in `box`. */
const inside = (box: Rectangle, point: { readonly x: number; readonly y: number }) =>
  point.x >= box.x &&
  point.y >= box.y &&
  point.x < box.x + box.width &&
  point.y < box.y + box.height;

/**
 * The downloads list as it is kept between launches, with where each file is
 * and whether the person saw it end; one kept before that was known was seen.
 */
const KeptDownloads = Schema.Struct({
  downloads: Schema.Array(
    Schema.Struct({
      entry: DesktopDownload,
      file: Schema.NullOr(Schema.String),
      seen: Schema.optionalKey(Schema.Boolean),
    }),
  ),
});

/** An address as a tab shows it: empty for a page not loaded yet. */
const shown = (url: string) => (url === "about:blank" ? "" : url);

/** The page's address as a tab shows it. */
const shownUrl = (contents: WebContents) => shown(contents.getURL());

/**
 * A still of a page, as the window's page draws it: a JPEG, which is made and
 * sent in a fraction of a PNG's time, so a still is there within a frame or two.
 */
const stillOf = (image: NativeImage) =>
  `data:image/jpeg;base64,${image.toJPEG(90).toString("base64")}`;

/**
 * The longest a covered page's view stays drawn while its picture is taken,
 * as its page loads: a page already drawn gives its picture in about 20 ms
 * at 1920x1080 and 45 ms at 2560x1440 (Linux, Electron 44, software
 * rendering).
 */
const STILL_WAIT_MS = 150;

/** The longest the browser's window waits for its page to lay out its tab before it shows anyway. */
const REVEAL_WAIT = "5 seconds";

/** Where a window's page has laid nothing out yet. */
const NOWHERE: BrowserPlacement = { bounds: null, covered: false, tab: null };

/** The desktop's browser in the app, as the rest of the app reaches it. */
export interface BrowserApp {
  readonly browser: DesktopBrowser;
  /** Opens `url`, a web link the system handed the app, in a tab of the person's own, in front. */
  readonly openFromSystem: (url: string) => void;
  /** The browser in its own window, as J3 Browser opens it (`openWindow` among the commands). */
  readonly openWindow: () => void;
  /** Whether the browser's own window is open, or on its way. */
  readonly windowOpen: () => boolean;
  /** Calls `listener` each time the browser's own window has closed. */
  readonly onWindowClosed: (listener: () => void) => void;
}

interface Pane {
  readonly window: BrowserWindow;
  placement: BrowserPlacement;
  /** The tab drawn as a still picture while the page covers it. */
  still: BrowserTabRef | null;
  /** How many times a tab was covered here: each covering's own count tells it from a later one. */
  coverings: number;
  /** The tab whose page fills the window, as a video in full screen does. */
  filling: BrowserTabRef | null;
  /**
   * Whether the window is on the person's screen yet. The browser's own
   * window shows once its page has laid out the tab in front, so its first
   * frame is the browser, never a blank window.
   */
  revealed: boolean;
}

/**
 * Serves the desktop's browser for as long as the scope lives. `main` is
 * the main window, whose page links the browser and shows the panel; the
 * browser's own window loads `appOrigin`'s `/browser` with `preload`.
 */
export const serveBrowser = (options: {
  readonly main: BrowserWindow;
  readonly appOrigin: string;
  readonly preload: string;
  /** The script that draws the bots' pointers in the tabs' pages. */
  readonly drawing: string;
  readonly fromApp: (event: IpcMainEvent | IpcMainInvokeEvent) => boolean;
  /** The server the app keeps, which alone the browser may be linked to. */
  readonly server: Effect.Effect<ServerOrigin | null>;
  /** The server the app keeps, now and as it changes. */
  readonly servers: Stream.Stream<ServerOrigin | null>;
  readonly backgroundColor: () => string;
  /** The language of the app's own words, for a tab's menu and a page's. */
  readonly language: Language;
  /** The app's icon, which a site's notification carries. */
  readonly appIcon: string;
}): Effect.Effect<
  BrowserApp,
  never,
  | Scope.Scope
  | FileSystem.FileSystem
  | Path.Path
  | DesktopSettings
  | ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const settings = yield* DesktopSettings;
    const path = yield* Path.Path;
    const userData = app.getPath("userData");
    const scratch = path.join(userData, "browser-files");
    // What a run before left: a bot's files the server never took.
    yield* fs.remove(scratch, { recursive: true, force: true }).pipe(Effect.ignore);
    const runFork = Effect.runForkWith(yield* Effect.context<never>());
    const mac = process.platform === "darwin";

    const downloads = new Map<string, Download>();
    // The list as an earlier launch left it, a private tab's downloads aside: one still coming in then did not finish.
    const keptDownloads = yield* makeKept(
      path.join(userData, "browser-downloads.json"),
      KeptDownloads,
      { downloads: [] },
    );
    for (const { entry, file, seen } of keptDownloads.get().downloads) {
      downloads.set(entry.id, {
        item: null,
        file,
        entry: entry.state === "progressing" ? { ...entry, state: "interrupted" } : entry,
        private: false,
        seen: seen ?? true,
      });
    }
    const keepDownloads = () =>
      keptDownloads.set({
        downloads: [...downloads.values()]
          .filter((download) => !download.private)
          .map(({ entry, file, seen }) => ({ entry, file, seen })),
      });
    const panes = new Map<BrowserPlace, Pane>([
      [
        "panel",
        {
          window: options.main,
          placement: NOWHERE,
          still: null,
          coverings: 0,
          filling: null,
          revealed: true,
        },
      ],
    ]);
    /** The tabs a bot is typing a saved login into, by how many fills run there: each shows as a still. */
    const held = new Map<BrowserTabRef, number>();
    /**
     * The tabs that take the keys back once they are drawn again: a held tab
     * that had them as the hold began, and one a menu over it took them from.
     */
    const refocus = new Set<BrowserTabRef>();
    const places = makePlaces(() => changed());
    const { order, front } = places;
    /** The last picture of each tab, made small, for its preview in the strip. */
    const previews = new Map<BrowserTabRef, string>();
    /**
     * The tabs whose page arrived while their view was hidden, until it is drawn: a hidden
     * view's capture gives what it drew last, which is not that page, or none.
     */
    const unseen = new Set<BrowserTabRef>();
    /** The tabs whose picture is taken once their page settles. */
    const settling = yield* FiberMap.make<BrowserTabRef>();
    /**
     * The tabs sent to the browser's window while it is on its way: they move
     * once the window's page is there to show them, so the panel keeps its
     * page until then.
     */
    let arriving: Array<BrowserTabRef> = [];
    /** What hears that the browser's own window has closed. */
    const windowClosed = new Set<() => void>();

    /** Whether `window` is on the person's screen: shown, and not minimized. */
    const onScreen = (window: BrowserWindow) =>
      !window.isDestroyed() && window.isVisible() && !window.isMinimized();

    /** Puts `window` in front of the person, restored if it was minimized. */
    const bringForward = (window: BrowserWindow | undefined) => {
      if (window === undefined || window.isDestroyed()) return;
      if (window.isMinimized()) window.restore();
      window.show();
      window.focus();
    };

    /** Whether the person has `ref` in front of them: in front of its place, on their screen. */
    const inSight = (ref: BrowserTabRef) => {
      const at = places.at(ref);
      const pane = at === undefined ? undefined : panes.get(at.place);
      return (
        at !== undefined &&
        pane !== undefined &&
        front[at.place] === ref &&
        pane.placement.bounds !== null &&
        onScreen(pane.window)
      );
    };
    const permissions = makePagePermissions({
      shared: yield* makeSiteBook(path.join(userData, "browser-sites.json")),
      tabOf: (contents) => browser.tabOf(contents),
      inSight,
      changed: () => changed(),
      toTab: (ref) => {
        const place = places.placeOf(ref);
        show(ref, place, place);
        bringForward(panes.get(place)?.window);
      },
      appIcon: options.appIcon,
    });

    const browser = yield* makeDesktopBrowser({
      permissions,
      // On Wayland no window is out of the person's sight: the tabs no window
      // shows wait hidden in one of the app's on their screen.
      ...(onWayland()
        ? { onScreen: () => [...panes.values()].map((pane) => pane.window).filter(onScreen) }
        : {}),
      scratch,
      drawing: options.drawing,
      downloading: (item, by, tab, privately) => {
        const id = Buffer.from(SecureRandom.randomBytesUnsafe(12)).toString("base64url");
        const download: Download = {
          item,
          file: null,
          private: privately,
          seen: false,
          entry: {
            id,
            name: item.getFilename().slice(0, 1024),
            received: 0,
            total: Math.max(0, item.getTotalBytes()),
            state: "progressing",
            by,
            tab,
            at: Math.floor(item.getStartTime() * 1000),
            inDownloads: by === "person",
          },
        };
        downloads.set(id, download);
        for (const old of [...downloads.keys()].slice(0, -DOWNLOADS_KEPT)) downloads.delete(old);
        const update = (state: DesktopDownload["state"]) => {
          download.entry = {
            ...download.entry,
            received: Math.max(0, item.getReceivedBytes()),
            total: Math.max(0, item.getTotalBytes()),
            state,
          };
          keepDownloads();
          changed();
        };
        item.on("updated", (_event, state) =>
          update(state === "interrupted" ? "interrupted" : "progressing"),
        );
        item.once("done", (_event, state) => {
          // The person's file is in their downloads folder; a bot's is the server's until handed over.
          if (state === "completed" && by === "person") download.file = item.getSavePath();
          // How it ended is news, unless the list is open to see it, which says so as it closes.
          download.seen = false;
          update(state);
        });
        keepDownloads();
        changed();
      },
      handedOver: (item, file) => {
        const download = [...downloads.values()].find((download) => download.item === item);
        if (download === undefined) return;
        download.file = file;
        // One that could not be put there is lost: the list says it did not finish.
        download.entry =
          file === null
            ? { ...download.entry, state: "interrupted" }
            : { ...download.entry, inDownloads: true };
        keepDownloads();
        changed();
      },
    }).pipe(Effect.orDie);

    const history = yield* makeHistoryStore(
      path.join(userData, HISTORY_FILE),
      path.join(userData, HISTORY_FILE_OF_016),
    );
    const zooms = yield* makeZoomStore(path.join(userData, "browser-zoom.json"));

    // The language the main window's page shows, which the pages' menus speak, and the
    // spelling follows until the person picks its languages.
    const i18n = () => options.language.i18n();
    let spelling = (yield* settings.get).browserSpelling;
    const shared = electronSession.fromPartition(BROWSER_PARTITION);
    /** Checks spelling in `session` in the languages chosen, or none. */
    const spellIn = (session: Session) => {
      const available = new Set(session.availableSpellCheckerLanguages);
      const dictionaries = (spelling ?? [i18n().locale])
        .map((language) => DICTIONARIES[language])
        .filter((dictionary) => available.has(dictionary));
      session.setSpellCheckerEnabled(dictionaries.length > 0);
      // A Mac's own spell checker finds the language by itself (Electron's API is a no-op there).
      if (dictionaries.length > 0 && process.platform !== "darwin") {
        session.setSpellCheckerLanguages(dictionaries);
      }
    };
    /** Every session of the browser's open tabs, and the shared sign-ins'. */
    const spellEverywhere = () => {
      const sessions = new Set([shared, ...browser.tabs().map((tab) => tab.contents.session)]);
      for (const session of sessions) spellIn(session);
    };
    spellIn(shared);
    options.language.onChange(() => {
      if (spelling === null) spellEverywhere();
    });
    yield* settings.changes.pipe(
      Stream.map((now) => now.browserSpelling),
      Stream.changesWith((a, b) => a?.join() === b?.join()),
      Stream.runForEach((chosen) =>
        Effect.sync(() => {
          spelling = chosen;
          spellEverywhere();
        }),
      ),
      Effect.forkScoped,
    );

    /** Who is on each tab, as the main window's page last said, and the bot it showed last. */
    let presence: BrowserPresence = [];
    let lastBot: BrowserLastBot = null;
    /** The bot a page's menu offers to ask: the one on the tab, most recent first, else the last one shown. */
    const askableOn = (ref: BrowserTabRef): BrowserAskable | null => {
      const onTab = presence.find((each) => each.tab === ref)?.bots[0];
      return onTab === undefined ? lastBot : { id: onTab.id, name: onTab.profile.name };
    };
    /**
     * Who makes the visit `ref`'s page makes now: the person, unless the server's hand led it,
     * then the bot on the tab most recently, as the main window's page last said.
     */
    const visitorOn = (ref: BrowserTabRef): BrowserVisitor => {
      if (browser.tab(ref)?.botLed() !== true) return { _tag: "person" };
      const onTab = presence.find((each) => each.tab === ref)?.bots[0];
      return {
        _tag: "bot",
        bot: onTab === undefined ? null : { id: onTab.id, name: onTab.profile.name },
      };
    };
    yield* serveImport({ fromApp: options.fromApp, history, browser });

    /**
     * The shared tabs open now, as the next launch opens them again; null while the last run's
     * still open again, when what is open is not all of them yet.
     */
    const sessionNow = (): BrowserSession | null => {
      if (restoring) return null;
      const tabs = order
        .flatMap((ref) => {
          const tab = browser.tab(ref);
          const at = places.at(ref);
          if (tab === undefined || at === undefined || tab.private || tab.contents.isDestroyed())
            return [];
          const url = shownUrl(tab.contents).slice(0, 8192);
          // The app's own page the tab shows, as the tab shows it: on its blank page alone.
          const internal = url === "" ? at.internal : null;
          // A new tab that never went anywhere leaves nothing to open again, as in Chrome.
          if (url === "" && internal === null) return [];
          return [
            {
              ref,
              url,
              internal,
              automated: tab.automated(),
              pinned: at.pinned,
              muted: tab.contents.isAudioMuted(),
              device: browser.heardBy(ref),
            },
          ];
        })
        .slice(0, SESSION_TABS_KEPT);
      const kept = new Set(tabs.map((tab) => tab.ref));
      return {
        tabs,
        front: [front.panel, front.window].find((ref) => ref !== null && kept.has(ref)) ?? null,
      };
    };
    const tabsKept = yield* makeSessionStore(
      path.join(userData, "browser-session.json"),
      sessionNow,
    );
    /** Whether the last run's tabs are still being opened again: what is open meanwhile is not all. */
    let restoring = tabsKept.saved !== null && tabsKept.saved.tabs.length > 0;
    /** Done once they are, or at once when none were kept. */
    const restored = yield* Deferred.make<void>();
    if (!restoring) Deferred.doneUnsafe(restored, Effect.void);

    // -----------------------------------------------------------------------
    // What the windows show

    const paneOf = (ref: BrowserTabRef) => panes.get(places.placeOf(ref));

    /** Keeps `image` as the picture of `ref`'s page, for its preview; an empty one keeps the last. */
    const keepPreview = (ref: BrowserTabRef, image: NativeImage) => {
      if (image.isEmpty() || places.at(ref) === undefined) return;
      const { width } = image.getSize();
      const small = width > PREVIEW_WIDTH ? image.resize({ width: PREVIEW_WIDTH }) : image;
      previews.set(ref, `data:image/jpeg;base64,${small.toJPEG(80).toString("base64")}`);
    };

    /**
     * Whether `ref`'s page is drawn as a view now, in front of a window on screen: not the app's
     * own page, a new tab's or one that failed, drawn by the window in its place.
     */
    const drawn = (ref: BrowserTabRef) => {
      const pane = paneOf(ref);
      const tab = browser.tab(ref);
      return (
        pane !== undefined &&
        tab !== undefined &&
        front[places.placeOf(ref)] === ref &&
        pane.still !== ref &&
        !pane.placement.covered &&
        pane.placement.bounds !== null &&
        onScreen(pane.window) &&
        !tab.contents.isDestroyed() &&
        tab.view.getVisible()
      );
    };

    /** Takes the picture of `ref`'s page as it is drawn now, for its preview. */
    const capturePreview = (ref: BrowserTabRef) => {
      const contents = browser.tab(ref)?.contents;
      if (contents === undefined || !drawn(ref)) return;
      void contents.capturePage().then(
        (image) => keepPreview(ref, image),
        () => undefined,
      );
    };

    const tabNow = (ref: BrowserTabRef): DesktopBrowserTab | null => {
      const tab = browser.tab(ref);
      const at = places.at(ref);
      if (tab === undefined || at === undefined || tab.contents.isDestroyed()) return null;
      const { contents } = tab;
      const url = shownUrl(contents).slice(0, 8192);
      return {
        ref,
        url,
        // A tab with no page yet has no title: Chromium's would be `about:blank`.
        title: url === "" ? "" : contents.getTitle().slice(0, 1024),
        loading: contents.isLoading(),
        canGoBack: contents.navigationHistory.canGoBack(),
        canGoForward: contents.navigationHistory.canGoForward(),
        zoom: Math.min(500, Math.max(25, Math.round(contents.getZoomFactor() * 100))),
        private: tab.private,
        held: held.has(ref),
        place: at.place,
        pending: at.pending === null || shown(at.pending) === "" ? null : at.pending.slice(0, 8192),
        failed:
          at.failed === null
            ? null
            : {
                url: at.failed.url.slice(0, 8192),
                code: at.failed.code,
                error: at.failed.error.slice(0, 256),
              },
        internal: url === "" ? at.internal : null,
        pinned: at.pinned,
        audible: contents.isCurrentlyAudible(),
        muted: contents.isAudioMuted(),
        icon: browser.icon(ref),
        asking: permissions.asking(ref),
        using: [...permissions.using(ref)],
        site: permissions.siteOf(tab),
        botOn: tab.automated(),
        loginOffer: browser.loginOffer(ref),
      };
    };

    const stateNow = (): DesktopBrowserState => ({
      tabs: order.flatMap((ref) => tabNow(ref) ?? []),
      front: { ...front },
      windowOpen: panes.has("window"),
      windowFocused: panes.get("window")?.window.isFocused() ?? false,
      canReopen: places.canReopen(),
      downloads: [...downloads.values()].map((download) => download.entry).toReversed(),
      downloadsUnseen: [...downloads.values()].some((download) => !download.seen),
      history: history.revision(),
      sites: [...permissions.sites()],
    });

    /**
     * Moves `window`'s tabs aside while it is off the screen, hidden or
     * minimized, and draws them in it again once it is back, with the tabs
     * the shelf kept meanwhile: a page that begins anew in a hidden window, as
     * one a navigation moves to another site does, never paints (verified on
     * Linux, Electron 44).
     */
    const shelveWhileAway = (window: BrowserWindow) => {
      const away = () => {
        browser.evacuate(window);
        changed();
      };
      const back = () => {
        browser.unshelve(window);
        changed();
      };
      window.on("hide", away);
      window.on("minimize", away);
      window.on("show", back);
      window.on("restore", back);
      // A page that fills the window fills it once it has its new size.
      window.on("enter-full-screen", changed);
      window.on("leave-full-screen", changed);
    };

    /** Draws each place's front tab where its window's page asked, and hides every other. */
    const draw = () => {
      // A still is of the tab in front there: one that went elsewhere, or closed, has none here.
      for (const [place, pane] of panes) {
        if (pane.still !== null && front[place] !== pane.still) pane.still = null;
      }
      for (const ref of order) {
        const pane = paneOf(ref);
        const at = places.at(ref);
        const tab = browser.tab(ref);
        if (pane === undefined || at === undefined || tab === undefined) continue;
        const { bounds } = pane.placement;
        // A page in full screen fills its window, over the window's own page.
        const filling = pane.filling === ref && pane.window.isFullScreen();
        // Something of the window over it, or a bot typing a login into it: a still, and no input.
        const covered = pane.placement.covered || held.has(ref);
        const inFront = front[at.place] === ref;
        const shows =
          inFront &&
          onScreen(pane.window) &&
          bounds !== null &&
          at.failed === null &&
          shownUrl(tab.contents) !== "";
        if (shows && covered) {
          if (pane.still !== ref) {
            pane.still = ref;
            const covering = ++pane.coverings;
            // A view that has not drawn its page, as a new tab's whose page came while something
            // lay over it, has no picture of it: the window draws nothing of the page until it is
            // uncovered.
            if (unseen.has(ref)) continue;
            // The picture first, then the view goes: the page never shows a hole.
            // Either way, only while it is still to be covered: what covered it may be gone by then.
            const stillCovered = () =>
              !pane.window.isDestroyed() && pane.still === ref && pane.coverings === covering;
            const cover = () => {
              if (stillCovered()) browser.cover(ref);
            };
            // A page that arrived but has not painted yet gives its picture only once it paints,
            // which a slow page takes seconds to (verified on Linux, Electron 44): while it loads,
            // its view, with nothing drawn, waits no longer than that over the window, and the
            // picture follows.
            if (tab.contents.isLoading()) {
              runFork(Effect.andThen(Effect.sleep(STILL_WAIT_MS), Effect.sync(cover)));
            }
            void tab.contents.capturePage().then((image) => {
              keepPreview(ref, image);
              if (!stillCovered()) return;
              // A view that has not painted yet gives an empty picture: the page keeps what it has.
              if (!image.isEmpty()) {
                pane.window.webContents.send(
                  IPC_CHANNELS.browserStill,
                  encodeStill({ tab: ref, image: stillOf(image) }),
                );
              }
              cover();
            }, cover);
          }
          continue;
        }
        if (pane.still === ref) pane.still = null;
        if (!shows || bounds === null) {
          browser.hide(ref);
          continue;
        }
        // The page's CSS pixels, in the window's own: the page may be zoomed.
        const scale = pane.window.webContents.getZoomFactor();
        const { width, height } = pane.window.getContentBounds();
        unseen.delete(ref);
        browser.show(
          ref,
          pane.window,
          filling
            ? { x: 0, y: 0, width, height }
            : {
                x: Math.round(bounds.x * scale),
                y: Math.round(bounds.y * scale),
                width: Math.max(0, Math.round(bounds.width * scale)),
                height: Math.max(0, Math.round(bounds.height * scale)),
              },
        );
        // Someone typing in the page as a bot's fill began has the keys there again.
        if (refocus.delete(ref) && pane.window.isFocused()) tab.contents.focus();
      }
    };

    let scheduled = false;
    /** Tells the windows the browser's state now, and draws it. */
    const tell = () => {
      scheduled = false;
      const state = encodeState(stateNow());
      for (const pane of panes.values()) {
        if (!pane.window.isDestroyed())
          pane.window.webContents.send(IPC_CHANNELS.browserChanged, state);
      }
      draw();
      if (!restoring) tabsKept.changed();
      closeIfEmpty();
    };
    /** Tells the windows the browser changed, once for everything that changes together. */
    const changed = () => {
      if (scheduled) return;
      scheduled = true;
      queueMicrotask(() => {
        if (scheduled) tell();
      });
    };
    shelveWhileAway(options.main);

    /**
     * The browser's own window closes once its last tab has left it, closed
     * or sent beside the conversation, as a browser's window does. Its pages
     * have already heard where that tab went, with the window still open.
     */
    const closeIfEmpty = () => {
      const pane = panes.get("window");
      if (
        pane === undefined ||
        !pane.revealed ||
        arriving.length > 0 ||
        places.inPlace("window").length > 0
      )
        return;
      pane.window.close();
    };

    /** The tab the person looks at in `place`: none while it is not on screen. */
    const lookedAt = (place: BrowserPlace) =>
      (panes.get(place)?.placement.bounds ?? null) === null ? null : front[place];

    // -----------------------------------------------------------------------
    // The browser's own window

    const openWindow = () => {
      const existing = panes.get("window");
      if (existing !== undefined) return existing;
      // Its tab strip is its top row, which its controls share.
      const window = windowWithControls(CONTROLS_ROW.browserStrip, {
        width: 1280,
        height: 860,
        minWidth: 480,
        minHeight: 360,
        show: false,
        title: BROWSER_NAME,
        backgroundColor: options.backgroundColor(),
        autoHideMenuBar: true,
        webPreferences: {
          preload: options.preload,
          contextIsolation: true,
          sandbox: true,
          nodeIntegration: false,
          webviewTag: false,
          // It draws while hidden, so the frame it shows with is the browser as it is now.
          backgroundThrottling: false,
        },
      });
      const pane: Pane = {
        window,
        placement: NOWHERE,
        still: null,
        coverings: 0,
        filling: null,
        revealed: false,
      };
      panes.set("window", pane);
      markBrowserWindow(window);
      // Shown once its page lays out its tab in front (`laidOut`); a page that cannot, as it is,
      // and one that has not in a while all the same, so the window is never kept from sight.
      window.webContents.once("did-fail-load", () => reveal(pane));
      window.webContents.once("render-process-gone", () => reveal(pane));
      runFork(Effect.sleep(REVEAL_WAIT).pipe(Effect.andThen(Effect.sync(() => reveal(pane)))));
      shelveWhileAway(window);
      window.on("focus", changed);
      window.on("blur", changed);
      window.on("close", () => {
        arriving = [];
        // Its tabs go beside the conversation; their views go to the shelf first.
        browser.evacuate(window);
        panes.delete("window");
        places.windowClosed();
        runFork(browser.focus(lookedAt("panel")));
        changed();
      });
      window.on("closed", () => {
        for (const listener of windowClosed) listener();
      });
      window
        .loadURL(`${options.appOrigin}/browser`)
        .catch((error: unknown) =>
          runFork(Effect.logError("Loading the browser's window failed", error)),
        );
      return pane;
    };

    /** A page in full screen no longer fills its window: it closed, or went to the other place. */
    const stopFilling = (ref: BrowserTabRef) => {
      for (const pane of panes.values()) {
        if (pane.filling !== ref) continue;
        pane.filling = null;
        if (!pane.window.isDestroyed() && pane.window.isFullScreen())
          pane.window.setFullScreen(false);
      }
    };

    /** The tabs sent to the browser's window while it was on its way move there. */
    const moveArriving = () => {
      if (arriving.length === 0) return;
      const refs = arriving;
      arriving = [];
      for (const ref of refs) places.put(ref, "window", true);
      runFork(browser.focus(front.window));
    };

    /** Puts the browser's window on the person's screen, in front, with every tab sent to it. */
    const reveal = (pane: Pane) => {
      if (pane.revealed || pane.window.isDestroyed()) return;
      pane.revealed = true;
      moveArriving();
      // Every tab sent to it closed on its way: there is nothing to show it for.
      if (places.inPlace("window").length === 0) {
        pane.window.close();
        return;
      }
      pane.window.show();
    };

    /**
     * The browser's window has laid out its page where `pane.placement` says:
     * the tabs sent to it while it was on its way move there now, and it shows
     * once its page lays out the tab in front.
     */
    const laidOut = (pane: Pane) => {
      if (pane.revealed || pane.placement.bounds === null) return;
      moveArriving();
      // With no tab left to show, as one closed on its way, it closes as it would show.
      if (pane.placement.tab === front.window) reveal(pane);
    };

    /** Puts `ref` in front of `place`, as the person asked from the window of `asker`. */
    const show = (ref: BrowserTabRef, place: BrowserPlace, asker: BrowserPlace) => {
      const from = places.at(ref)?.place;
      if (from !== undefined && from !== place) stopFilling(ref);
      // Sent to the browser's window while it is on its way, the tab moves once the window is there.
      if (place === "window" && !openWindow().revealed) {
        if (!arriving.includes(ref)) arriving.push(ref);
        return;
      }
      // The tab that leaves the front is kept as it looked, for its preview.
      const leaving = front[place];
      if (leaving !== null && leaving !== ref) capturePreview(leaving);
      places.put(ref, place, true);
      const pane = panes.get(place);
      // Sent to the other place, or picked there from this one, the tab is followed there:
      // the main window shows again where it was hidden, as when the app started as J3 Browser.
      if (pane !== undefined && from !== undefined && (from !== place || asker !== place)) {
        bringForward(pane.window);
      }
      runFork(browser.focus(ref));
    };

    // -----------------------------------------------------------------------
    // Each tab, as the browser tells of it

    /**
     * The tabs of the last run on their way back to their page, by its address. A page coming
     * back is no visit the person made, and the history keeps none; Chromium loads it as a
     * reload, which it lists but counts for none.
     */
    const returning = new Map<BrowserTabRef, string>();

    const follow = (event: LocalBrowserEvent) =>
      Effect.sync(() => {
        switch (event.type) {
          case "opened": {
            const { tab, opener } = event;
            places.opened(tab.ref, tab.private, opener);
            watch(tab.ref, tab.contents);
            spellIn(tab.contents.session);
            // A page the person opened from their tab comes in front of them there.
            if (opener !== null && !event.background) {
              places.put(tab.ref, places.placeOf(opener), true);
              runFork(browser.focus(tab.ref));
            }
            changed();
            return;
          }
          case "changed":
          case "offered":
            changed();
            return;
          case "filled":
            // As Chromium's autofill leaves the person in the filled field, not on the key.
            focusPage(event.tab);
            return;
          case "held": {
            const holds = (held.get(event.tab) ?? 0) + (event.held ? 1 : -1);
            if (holds > 0) held.set(event.tab, holds);
            else held.delete(event.tab);
            if (event.held && holds === 1 && browser.tab(event.tab)?.contents.isFocused() === true)
              refocus.add(event.tab);
            changed();
            return;
          }
          case "closed": {
            permissions.closed(event.tab);
            const leftFront = places.closed(event.tab);
            previews.delete(event.tab);
            unseen.delete(event.tab);
            returning.delete(event.tab);
            runFork(FiberMap.remove(settling, event.tab));
            stopFilling(event.tab);
            arriving = arriving.filter((ref) => ref !== event.tab);
            held.delete(event.tab);
            refocus.delete(event.tab);
            // The person now looks at the tab that took its place, if that place is on screen.
            if (leftFront !== null) runFork(browser.focus(lookedAt(leftFront)));
            changed();
            return;
          }
        }
      });

    /** Listens to what a tab's page does that the windows show. */
    const watch = (ref: BrowserTabRef, contents: WebContents) => {
      const isPrivate = browser.tab(ref)?.private ?? true;
      // The entry the page last stood at in its tab's history: a page that commits at it again,
      // with the history as it was, is the page loaded again, a reload in Chromium's terms.
      let standing: {
        readonly url: string;
        readonly index: number;
        readonly length: number;
      } | null = null;
      const standingNow = (url: string) => ({
        url,
        index: contents.navigationHistory.getActiveIndex(),
        length: contents.navigationHistory.length(),
      });
      contents.on("did-start-loading", changed);
      contents.on("did-stop-loading", () => {
        // A page that settles in front is kept as it looks, for its preview once it is not.
        runFork(
          FiberMap.run(
            settling,
            ref,
            Effect.andThen(
              Effect.sleep(PREVIEW_SETTLE_MS),
              Effect.sync(() => capturePreview(ref)),
            ),
          ).pipe(Effect.asVoid),
        );
        // Whatever was on its way arrived, failed or turned into a download.
        places.pending(ref, null);
        returning.delete(ref);
        changed();
      });
      contents.on("audio-state-changed", changed);
      contents.on("page-title-updated", (_event, title) => {
        const url = shownUrl(contents);
        // The title a page settles on names it in the history.
        if (!isPrivate && url !== "") history.retitled(url, title);
        changed();
      });
      contents.on("did-navigate-in-page", (_event, url, isMainFrame) => {
        if (isMainFrame) standing = standingNow(url);
        changed();
      });
      contents.on("did-start-navigation", (details) => {
        if (details.isMainFrame) {
          // The address shows at once when the person or a bot asked for it, as the browser
          // started it; a page's own navigation shows only once it arrives, so the page cannot
          // name another site.
          const asked =
            (browser.tab(ref)?.takeNavigationAsked() ?? false) &&
            (details.initiator === null || details.initiator === undefined);
          if (!details.isSameDocument) {
            places.failed(ref, null);
            places.pending(ref, asked ? details.url : null);
            // Anything but the page coming back is a navigation of its own.
            if (asked || returning.get(ref) !== details.url) returning.delete(ref);
          }
        }
        changed();
      });
      contents.on("did-redirect-navigation", (details) => {
        const pending = places.at(ref)?.pending ?? null;
        if (pending !== null && details.isMainFrame && !details.isSameDocument) {
          places.pending(ref, details.url);
        }
      });
      contents.on("did-navigate", (_event, url) => {
        places.pending(ref, null);
        if (url !== "about:blank") places.navigated(ref, url);
        // A site's first page after a launch takes the zoom the person kept for it; Chromium
        // holds it for the site's next pages while the app runs. A private tab keeps none:
        // Chromium holds what the person gave it while it lives.
        if (!isPrivate) {
          const kept = zooms.of(url);
          if (Math.round(contents.getZoomFactor() * 100) !== kept) {
            contents.setZoomFactor(kept / 100);
          }
        }
        const before = standing;
        standing = standingNow(url);
        if (browser.tab(ref)?.view.getVisible() === false) unseen.add(ref);
        else unseen.delete(ref);
        const reload =
          before !== null &&
          before.url === url &&
          before.index === standing.index &&
          before.length === standing.length;
        const returned = returning.delete(ref);
        // As Chromium's history: back and forward are visits, a reload one that counts for none.
        if (!isPrivate && !returned && /^https?:/.test(url)) {
          const by = visitorOn(ref);
          runFork(
            Effect.map(Clock.currentTimeMillis, (at) =>
              history.visited({ url, title: contents.getTitle(), at, by }, reload),
            ),
          );
        }
        changed();
      });
      contents.on("did-fail-load", (_event, code, error, url, isMainFrame) => {
        if (!isMainFrame) return;
        returning.delete(ref);
        // Its error page commits with no `did-navigate`: the page that commits next is no reload.
        standing = null;
        // Another navigation that cut this one short is still on its way.
        if (places.at(ref)?.pending === url) places.pending(ref, null);
        // -3: cut short by another navigation, or stopped; not a failure to show.
        if (code !== -3) places.failed(ref, { url, code, error });
      });
      contents.on("zoom-changed", (_event, direction) => {
        zoomPage(contents, direction === "in" ? "in" : "out");
        zoomed(ref, contents);
        changed();
      });
      contents.on("enter-html-full-screen", () => {
        // Only the person's: a bot's click on a video's button never takes their screen.
        if (browser.tab(ref)?.personLed() !== true) {
          contents.executeJavaScript("document.exitFullscreen()").catch(() => undefined);
          return;
        }
        const pane = paneOf(ref);
        if (pane === undefined) return;
        pane.filling = ref;
        changed();
      });
      contents.on("leave-html-full-screen", () => {
        const pane = paneOf(ref);
        if (pane?.filling !== ref) return;
        pane.filling = null;
        changed();
      });
      contents.on("context-menu", (_event, params) => openMenu(ref, params));
      contents.on("found-in-page", (_event, result) => {
        const pane = paneOf(ref);
        if (pane === undefined || pane.window.isDestroyed()) return;
        pane.window.webContents.send(
          IPC_CHANNELS.browserFound,
          encodeFound({
            tab: ref,
            active: Math.max(0, result.activeMatchOrdinal),
            matches: Math.max(0, result.matches),
          }),
        );
      });
      // The browser's shortcuts, pressed while the page has the keys, go to its window's page.
      contents.on("before-input-event", (event, input) => {
        if (input.type !== "keyDown") return;
        const shortcut = browserShortcutOf(
          {
            key: input.key,
            ctrl: input.control,
            meta: input.meta,
            shift: input.shift,
            alt: input.alt,
          },
          { mac, loading: contents.isLoading() },
        );
        const pane = paneOf(ref);
        if (shortcut === null || pane === undefined || pane.window.isDestroyed()) return;
        event.preventDefault();
        // What it opens has the keys: Escape closes the downloads list, not the page.
        if (shortcutTakesTheKeys(shortcut)) pane.window.webContents.focus();
        pane.window.webContents.send(IPC_CHANNELS.browserShortcut, encodeShortcut(shortcut));
      });
      // As in the window's own page: its window has no menu bar for Alt to show.
      opensMenuFromKeys(contents, () => {
        const pane = paneOf(ref);
        return pane === undefined || pane.window.isDestroyed() ? null : pane.window;
      });
    };

    yield* browser.local.pipe(Stream.runForEach(follow), Effect.forkScoped);

    /** Keeps the zoom the person gave a shared tab's site; a private tab's is forgotten with it. */
    const zoomed = (ref: BrowserTabRef, contents: WebContents) => {
      if (browser.tab(ref)?.private === false) {
        zooms.zoomed(contents.getURL(), Math.round(contents.getZoomFactor() * 100));
      }
    };

    /** Asks where to save `ref`'s page as a PDF, and saves it there. */
    const savePdf = (ref: BrowserTabRef) => {
      const tab = browser.tab(ref);
      const pane = paneOf(ref);
      if (tab === undefined || pane === undefined || pane.window.isDestroyed()) return;
      const title = tab.contents.getTitle().trim();
      const name = `${savedName(title === "" ? i18n().t("desktopBrowser.newTab") : title)}.pdf`;
      runFork(
        Effect.gen(function* () {
          const failed = (cause: unknown) =>
            new BrowserHostError({ reason: "page", detail: String(cause).slice(0, 500) });
          const chosen = yield* Effect.tryPromise({
            try: () =>
              dialog.showSaveDialog(pane.window, {
                defaultPath: path.join(app.getPath("downloads"), name),
                filters: [{ name: "PDF", extensions: ["pdf"] }],
              }),
            catch: failed,
          });
          if (chosen.canceled || chosen.filePath === undefined || tab.contents.isDestroyed())
            return;
          const pdf = yield* Effect.tryPromise({
            try: () => tab.contents.printToPDF({ printBackground: true }),
            catch: failed,
          });
          yield* fs.writeFile(chosen.filePath, pdf);
        }).pipe(
          // The person asked for the file, and is told it is not there.
          Effect.catch((error) =>
            Effect.andThen(
              Effect.logWarning("Saving a page as a PDF failed", error),
              Effect.sync(() => {
                if (pane.window.isDestroyed()) return;
                void dialog.showMessageBox(pane.window, {
                  type: "error",
                  message: i18n().t("desktopBrowser.inPage.savePdfFailed"),
                });
              }),
            ),
          ),
        ),
      );
    };

    /** `place`'s window fills the screen, or stops filling it. */
    const fullscreen = (place: BrowserPlace) => {
      const window = panes.get(place)?.window;
      if (window !== undefined && !window.isDestroyed())
        window.setFullScreen(!window.isFullScreen());
    };

    // -----------------------------------------------------------------------
    // The page's menu

    /** Opens `url` in a new tab of `place`, behind the person's, beside `opener`'s. */
    const openBehind = (
      url: string,
      isPrivate: boolean,
      place: BrowserPlace,
      opener: BrowserTabRef,
    ) =>
      runFork(
        Effect.gen(function* () {
          const tab = yield* browser.openForPerson({ private: isPrivate });
          places.openedInPlace(tab.ref, tab.private, place, opener);
          yield* browser.personUsed(tab.ref);
          tab.navigationAsked();
          tab.contents.loadURL(url).catch(() => undefined);
        }).pipe(Effect.catch((error) => Effect.logWarning("Opening a tab failed", error))),
      );

    /**
     * `about` as an ask carries it: a selection cut to the most it takes, a
     * link's words on one line, and an image's address only when it is a web
     * page's that fits: a picture inside the page (`data:`, `blob:`) has none
     * worth giving, and its file says it all.
     */
    const within = (about: MenuAsked, file: AskedImage | null): AskedAbout => {
      switch (about._tag) {
        case "page":
          return about;
        case "selection":
          return { _tag: "selection", text: about.text.slice(0, MAX_ASKED_SELECTION) };
        case "image":
          return {
            _tag: "image",
            url:
              /^https?:\/\//iu.test(about.url) && about.url.length <= MAX_ASKED_ADDRESS
                ? about.url
                : "",
            file,
          };
        case "link": {
          const words = about.text.replace(/\s+/g, " ").trim().slice(0, MAX_PAGE_TITLE_LENGTH);
          return { _tag: "link", url: about.url, ...(words === "" ? {} : { text: words }) };
        }
      }
    };

    /** Hands what the person asked about to the main window's page, which opens the bot's conversation with it. */
    const ask = (ref: BrowserTabRef, bot: BrowserAskable, about: MenuAsked) => {
      const tab = browser.tab(ref);
      if (tab === undefined || tab.private) return;
      const { contents } = tab;
      const url = shownUrl(contents);
      // A tab with no page yet has nothing to ask about.
      if (url === "") return;
      const icon = browser.icon(ref);
      const page = {
        url: url.slice(0, MAX_ASKED_ADDRESS),
        title: contents.getTitle().slice(0, MAX_PAGE_TITLE_LENGTH),
        ...(icon === null ? {} : { icon }),
      };
      void (
        about._tag === "image" ? fetchImage(contents.session, about.url) : Promise.resolve(null)
      ).then((file) => {
        const asked = checkAsk({
          bot: bot.id,
          tab: ref,
          place: places.placeOf(ref),
          page,
          about: within(about, file),
        });
        const { main } = options;
        if (Option.isNone(asked) || main.isDestroyed()) return;
        main.webContents.send(IPC_CHANNELS.browserAsk, encodeAsk(asked.value));
        if (main.isMinimized()) main.restore();
        main.show();
        main.focus();
      });
    };

    const perform = (ref: BrowserTabRef, action: PageAction, params: ContextMenuParams) => {
      const tab = browser.tab(ref);
      if (tab === undefined || tab.contents.isDestroyed()) return;
      const { contents } = tab;
      const place = places.placeOf(ref);
      switch (action._tag) {
        case "open":
          return openBehind(action.url, action.private, place, ref);
        case "search":
          return openBehind(searchFor(action.text), tab.private, place, ref);
        case "copyText":
          return clipboard.writeText(action.text);
        case "download":
          // The person's: it goes to their downloads folder.
          runFork(browser.personUsed(ref));
          return contents.downloadURL(action.url);
        case "copyImage":
          return contents.copyImageAt(params.x, params.y);
        case "edit":
          switch (action.edit) {
            case "undo":
              return contents.undo();
            case "redo":
              return contents.redo();
            case "cut":
              return contents.cut();
            case "copy":
              return contents.copy();
            case "paste":
              return contents.paste();
            case "pasteAsText":
              return contents.pasteAndMatchStyle();
            case "selectAll":
              return contents.selectAll();
          }
          return;
        case "replaceMisspelling":
          return contents.replaceMisspelling(action.word);
        case "learnWord":
          contents.session.addWordToSpellCheckerDictionary(action.word);
          return;
        case "back":
        case "forward":
        case "reload":
        case "print":
        case "savePdf":
          return command({ _tag: action._tag, tab: ref }, place);
        case "ask":
          return ask(ref, action.bot, action.about);
      }
    };

    // -----------------------------------------------------------------------
    // The menus over a tab: a page's and a tab's own. Each window's page draws
    // them, in the app's look, over the tab's still, and says which row the
    // person picked. One is open at a time: a newer one takes its place.

    /** A row of a drawn menu, with what picking it does. */
    type MenuEntry =
      | {
          readonly _tag: "item";
          readonly label: string;
          readonly enabled: boolean;
          readonly run: () => void;
        }
      | { readonly _tag: "note"; readonly label: string }
      | { readonly _tag: "separator" };

    let menus = 0;
    let drawnMenu: {
      readonly id: string;
      readonly place: BrowserPlace;
      readonly entries: ReadonlyArray<MenuEntry>;
      /** After the answer, the row's work done: `picked`, the row the person chose, if any. */
      readonly done: (picked: MenuEntry | null) => void;
    } | null = null;

    /** Has `place`'s window draw `entries` as a menu over `ref`, opening `at`, in its page's CSS pixels. */
    const drawMenu = (
      place: BrowserPlace,
      ref: BrowserTabRef,
      at: { readonly x: number; readonly y: number },
      entries: ReadonlyArray<MenuEntry>,
      done: (picked: MenuEntry | null) => void,
    ) => {
      const pane = panes.get(place);
      if (pane === undefined || pane.window.isDestroyed() || entries.length === 0) return;
      const before = drawnMenu;
      menus += 1;
      const id = `menu-${menus}`;
      drawnMenu = { id, place, entries, done };
      // The one it takes the place of ends unanswered.
      before?.done(null);
      const menu = checkMenu({
        id,
        tab: ref,
        at: { x: Math.round(at.x), y: Math.round(at.y) },
        fills: pane.filling === ref && pane.window.isFullScreen(),
        rows: entries.map((entry): BrowserMenuRow =>
          entry._tag === "item"
            ? { _tag: "item", label: entry.label, enabled: entry.enabled }
            : entry,
        ),
      });
      if (Option.isNone(menu)) {
        drawnMenu = null;
        return;
      }
      // The keys go to the menu: the page under it had them.
      pane.window.webContents.focus();
      pane.window.webContents.send(IPC_CHANNELS.browserContextMenu, encodeMenu(menu.value));
    };

    /** The person is done with the drawn menu `id` in `from`'s window: picked `chosen`, or closed it. */
    const menuDone = (id: string, chosen: number | null, from: BrowserPlace) => {
      const menu = drawnMenu;
      if (menu === null || menu.id !== id || menu.place !== from) return;
      drawnMenu = null;
      const entry = chosen === null ? undefined : menu.entries[chosen];
      const picked = entry?._tag === "item" && entry.enabled ? entry : null;
      picked?.run();
      menu.done(picked);
    };

    /** Gives `ref`'s page the keys again, at once if it is drawn, else once it is. */
    const focusPage = (ref: BrowserTabRef) => {
      const pane = paneOf(ref);
      const tab = browser.tab(ref);
      if (pane === undefined || tab === undefined || !pane.window.isFocused()) return;
      if (drawn(ref)) tab.contents.focus();
      else refocus.add(ref);
    };

    /**
     * The page's menu for the person's right-click, or their menu key: never
     * for a bot's, whose clicks reach the page through its debugger.
     */
    const openMenu = (ref: BrowserTabRef, params: ContextMenuParams) => {
      const tab = browser.tab(ref);
      const pane = paneOf(ref);
      if (tab === undefined || pane === undefined || pane.window.isDestroyed()) return;
      if (!tab.personLed()) return;
      const { navigationHistory } = tab.contents;
      const items = pageMenu(
        params,
        {
          private: tab.private,
          canGoBack: navigationHistory.canGoBack(),
          canGoForward: navigationHistory.canGoForward(),
          askable: askableOn(ref),
        },
        i18n(),
      );
      /** The rows that take the person to their conversation: the asks. */
      const away = new Set<MenuEntry>();
      const entries = items.map((item: PageMenuItem): MenuEntry => {
        if (item._tag !== "item") return item;
        const { action } = item;
        const entry: MenuEntry = {
          _tag: "item",
          label: item.label,
          enabled: item.enabled,
          run: () => {
            // An edit is the focused field's: the page has the keys back before it.
            if (action._tag !== "ask" && !tab.contents.isDestroyed()) tab.contents.focus();
            perform(ref, action, params);
          },
        };
        if (action._tag === "ask") away.add(entry);
        return entry;
      });
      // At the point the person clicked, or the one the page gives for their menu key: the
      // page's point is in its view, which lies where the window draws the tab, in the window's
      // pixels; the window's page counts in its own CSS pixels.
      const view = tab.view.getBounds();
      const zoom = pane.window.webContents.getZoomFactor();
      drawMenu(
        places.placeOf(ref),
        ref,
        { x: (view.x + params.x) / zoom, y: (view.y + params.y) / zoom },
        entries,
        // The person stays on the page, but for an ask: the page has the keys again.
        (picked) => {
          if (picked === null || !away.has(picked)) focusPage(ref);
        },
      );
    };

    // The shared tabs the last run left open again, in their order, beside the conversation,
    // with the one in front of the person in front again.
    if (tabsKept.saved !== null) {
      const saved = tabsKept.saved;
      yield* Effect.gen(function* () {
        for (const kept of saved.tabs) {
          if (kept.url !== "") returning.set(kept.ref, kept.url);
          const tab = yield* browser
            .restore({
              ref: kept.ref,
              url: kept.url,
              automated: kept.automated,
              device: kept.device,
            })
            .pipe(
              Effect.catch((error) =>
                Effect.as(
                  Effect.logWarning("A tab of the last run did not open again", error),
                  null,
                ),
              ),
            );
          if (tab === null) {
            returning.delete(kept.ref);
            continue;
          }
          places.opened(tab.ref, false, null);
          // Each goes last, so a pinned one is last of the pinned: the pinned come first, as kept.
          if (kept.pinned) places.pin(tab.ref, true);
          if (kept.internal !== null) places.showPage(tab.ref, kept.internal);
          if (kept.muted) tab.contents.setAudioMuted(true);
        }
        if (saved.front !== null && places.at(saved.front) !== undefined)
          places.put(saved.front, "panel", true);
      }).pipe(
        Effect.ensuring(
          Effect.andThen(
            Effect.sync(() => {
              restoring = false;
              changed();
            }),
            Deferred.succeed(restored, undefined),
          ),
        ),
        Effect.forkScoped,
      );
    }

    // -----------------------------------------------------------------------
    // The person's commands

    /** Opens `ref`'s own menu `at`, in `from`'s window. */
    const tabMenu: Parameters<typeof makeCommand>[0]["tabMenu"] = (ref, from, at) => {
      const tab = tabNow(ref);
      if (tab === null) return;
      const here = places.inPlace(tab.place).flatMap((each) => tabNow(each) ?? []);
      const entries = tabMenuOf(tab, here, places.canReopen(), options.language.i18n());
      drawMenu(
        from,
        ref,
        at,
        entries.map((entry): MenuEntry =>
          entry.kind === "separator"
            ? { _tag: "separator" }
            : {
                _tag: "item",
                label: entry.label,
                enabled: entry.enabled,
                run: () => command(entry.command, from),
              },
        ),
        () => undefined,
      );
    };

    /**
     * The tab dragged out of a window's strip, from where the pointer is: the
     * other window's strip shows where it would go, and hears where that is.
     * Let go over the other window, the tab goes there, in front; let go out
     * of both windows, a tab beside the conversation goes to the browser's
     * own window, as a tab torn out of a browser does. Anywhere else it stays.
     * On Wayland a window cannot know where it is on the screen, so the other
     * window is never found under the pointer: only the tearing out works there.
     */
    let dragging: {
      readonly tab: BrowserTabRef;
      readonly from: BrowserPlace;
      index: number | null;
    } | null = null;
    const dragged: Parameters<typeof makeCommand>[0]["dragged"] = (asked, from) => {
      const source = panes.get(from);
      if (source === undefined || source.window.isDestroyed()) return;
      const to: BrowserPlace = from === "panel" ? "window" : "panel";
      const target = panes.get(to);
      // In the screen's coordinates, from the page's CSS pixels.
      const scale = source.window.webContents.getZoomFactor();
      const origin = source.window.getContentBounds();
      const point =
        asked.at === null
          ? null
          : { x: origin.x + asked.at.x * scale, y: origin.y + asked.at.y * scale };
      const overSource = point !== null && inside(source.window.getBounds(), point);
      const over =
        point !== null &&
        !overSource &&
        !onWayland() &&
        target !== undefined &&
        onScreen(target.window) &&
        inside(target.window.getContentBounds(), point)
          ? target
          : undefined;
      if (dragging?.tab !== asked.tab || dragging.from !== from) {
        dragging = { tab: asked.tab, from, index: null };
      }
      if (over === undefined) dragging.index = null;
      const letGoOver = asked.dropped && over !== undefined;
      const tellTarget = () => {
        if (target === undefined || target.window.isDestroyed()) return;
        const bounds = target.window.getContentBounds();
        const zoom = target.window.webContents.getZoomFactor();
        target.window.webContents.send(
          IPC_CHANNELS.browserDragOver,
          encodeDragOver({
            tab: asked.tab,
            at:
              over === undefined || point === null || asked.dropped
                ? null
                : { x: (point.x - bounds.x) / zoom, y: (point.y - bounds.y) / zoom },
          }),
        );
      };
      // Let go over it, the window hears of the tab in its strip before its room closes.
      if (!letGoOver) tellTarget();
      if (!asked.dropped && asked.at !== null) return;
      const index = dragging.index;
      dragging = null;
      if (!asked.dropped || point === null) return;
      if (over !== undefined) {
        command(
          { _tag: "move", tab: asked.tab, place: to, index: index ?? places.inPlace(to).length },
          from,
        );
        tell();
        tellTarget();
      } else if (from === "panel" && !overSource) {
        command(
          { _tag: "move", tab: asked.tab, place: "window", index: places.inPlace("window").length },
          from,
        );
      }
    };

    /**
     * The browser in its own window, as J3 Browser opens it, once the last
     * run's tabs are open again: the window comes forward when it is open (one
     * on its way shows by itself); otherwise every tab beside the conversation
     * goes to it, the one in front there still in front, or it opens with a
     * new tab when there is none.
     */
    const openOwnWindow = () =>
      runFork(
        Deferred.await(restored).pipe(
          Effect.andThen(
            Effect.sync(() => {
              const open = panes.get("window");
              if (open !== undefined) {
                if (open.revealed) bringForward(open.window);
                return;
              }
              const beside = places.inPlace("panel");
              if (beside.length === 0) {
                command({ _tag: "openFirstTab", place: "window" }, "window");
                return;
              }
              const inFront = front.panel;
              for (const ref of beside) if (ref !== inFront) show(ref, "window", "window");
              if (inFront !== null) show(inFront, "window", "window");
            }),
          ),
        ),
      );

    const command = makeCommand({
      browser,
      permissions,
      places,
      downloads,
      clearDownloads: () => {
        for (const [id, download] of downloads) {
          if (download.entry.state !== "progressing") downloads.delete(id);
        }
        keepDownloads();
        changed();
      },
      seeDownloads: () => {
        if ([...downloads.values()].every((download) => download.seen)) return;
        for (const download of downloads.values()) download.seen = true;
        keepDownloads();
        changed();
      },
      history,
      clearCache: () => electronSession.fromPartition(BROWSER_PARTITION).clearCache(),
      show,
      tabMenu,
      menuDone,
      dragged,
      dragTarget: (ref, from, index) => {
        // Only the window the tab is dragged over, which is not the one it left.
        if (dragging?.tab === ref && dragging.from !== from) dragging.index = index;
      },
      closeWindow: () => panes.get("window")?.window.close(),
      raiseWindow: () => bringForward(panes.get("window")?.window),
      openWindow: openOwnWindow,
      restored: Deferred.await(restored),
      zoomed,
      savePdf,
      fullscreen,
      changed,
      runFork,
    });

    // -----------------------------------------------------------------------
    // The link to the server

    const link = yield* FiberHandle.make<void, never>();
    let linkedAs: {
      readonly server: ServerOrigin;
      readonly key: string;
      readonly token: Redacted.Redacted<string>;
    } | null = null;
    /** Whether `server` no longer takes `token`: its socket ticket says so. */
    const refuses = (server: ServerOrigin, token: Redacted.Redacted<string>) =>
      Effect.promise(() =>
        electronFetch(new URL(HTTP_PATHS.socketTicket, server).href, {
          method: "POST",
          headers: { authorization: `Bearer ${Redacted.value(token)}` },
        }).then(
          (response) => response.status === 401,
          () => false,
        ),
      );
    const unlink = Effect.suspend(() => {
      linkedAs = null;
      return FiberHandle.clear(link);
    });
    // The tabs end as the app quits, but the person closed none of them: the server keeps them,
    // waiting for the next launch to open them again, and hears of no tab closing.
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        const quitting = () => runFork(unlink);
        app.on("before-quit", quitting);
        return quitting;
      }),
      (quitting) => Effect.sync(() => app.off("before-quit", quitting)),
    );
    // A server the app no longer keeps loses the browser at once, whatever its token.
    yield* options.servers.pipe(
      Stream.runForEach((server) =>
        linkedAs !== null && linkedAs.server !== server ? unlink : Effect.void,
      ),
      Effect.forkScoped,
    );
    // A device the server no longer takes keeps none of its sign-ins: one not emptied now is
    // emptied as the browser next starts.
    const forgetSignIns = Effect.andThen(
      Effect.sync(() => {
        // Its tabs are no server's now: the next launch opens them as the person's new ones.
        browser.forgetHeard();
        changed();
      }),
      browser.forgetSignIns.pipe(
        Effect.catch((error) =>
          Effect.logError(
            "The sign-ins of a device the server no longer takes stay for now",
            error,
          ),
        ),
      ),
    );
    const linkTo = Effect.fn("DesktopBrowser.linkTo")(function* (asked: BrowserLink) {
      if (asked === null) {
        const was = linkedAs;
        yield* unlink;
        // The page may hear of a revoked device before the link does: the sign-ins go all the
        // same, unless the browser was linked again meanwhile, and they are that link's now.
        if (was !== null && (yield* refuses(was.server, was.token)) && linkedAs === null) {
          yield* forgetSignIns;
        }
        return;
      }
      // Only the server the app keeps: a page cannot point the browser anywhere else.
      if ((yield* options.server) !== asked.server) return;
      const key = `${asked.server} ${asked.deviceId} ${asked.token}`;
      if (key === linkedAs?.key) return;
      const token = Redacted.make<string>(asked.token);
      linkedAs = { server: asked.server, key, token };
      yield* FiberHandle.run(
        link,
        linkToServer({
          origin: asked.server,
          token,
          host: browser.hostFor(asked.deviceId),
          refused: refuses(asked.server, token),
          onRefused: Effect.andThen(
            forgetSignIns,
            Effect.sync(() => {
              linkedAs = null;
            }),
          ),
          ended: (end) => Effect.logDebug("The browser's link to the server ended", end),
        }),
      );
    });

    // -----------------------------------------------------------------------
    // The windows' pages

    /** The place whose window `event` came from, if it is one of the app's own pages there. */
    const senderPlace = (event: IpcMainEvent | IpcMainInvokeEvent): BrowserPlace | null => {
      if (!options.fromApp(event)) return null;
      for (const [place, pane] of panes) {
        if (!pane.window.isDestroyed() && pane.window.webContents === event.sender) return place;
      }
      return null;
    };

    const runPromise = Effect.runPromiseWith(yield* Effect.context<never>());

    yield* Effect.acquireRelease(
      Effect.sync(() => {
        ipcMain.on(IPC_CHANNELS.browserLink, (event, raw: unknown) => {
          const decoded = decodeLink(raw);
          // The main window's page is the one signed in to the server.
          if (senderPlace(event) !== "panel" || Option.isNone(decoded)) return;
          runFork(linkTo(decoded.value));
        });
        ipcMain.handle(IPC_CHANNELS.browserState, (event) =>
          senderPlace(event) === null ? null : encodeState(stateNow()),
        );
        ipcMain.on(IPC_CHANNELS.browserCommand, (event, raw: unknown) => {
          const decoded = decodeCommand(raw);
          const place = senderPlace(event);
          if (place !== null && Option.isSome(decoded)) command(decoded.value, place);
        });
        ipcMain.handle(IPC_CHANNELS.browserPreview, (event, raw: unknown) => {
          const decoded = decodeRef(raw);
          if (senderPlace(event) === null || Option.isNone(decoded)) return null;
          const image = previews.get(decoded.value);
          return image === undefined ? null : encodeStill({ tab: decoded.value, image });
        });
        ipcMain.on(IPC_CHANNELS.browserPlace, (event, raw: unknown) => {
          const place = senderPlace(event);
          const decoded = decodePlacement(raw);
          const pane = place === null ? undefined : panes.get(place);
          if (pane === undefined || Option.isNone(decoded)) return;
          pane.placement = decoded.value;
          if (place === "window") laidOut(pane);
          draw();
        });
        // Only the main window's page: its conversation's client knows who is on the tabs.
        ipcMain.on(IPC_CHANNELS.browserPresence, (event, raw: unknown) => {
          const decoded = decodePresence(raw);
          if (senderPlace(event) === "panel" && Option.isSome(decoded)) {
            presence = decoded.value;
            runFork(browser.presence(decoded.value));
          }
        });
        ipcMain.on(IPC_CHANNELS.browserLastBot, (event, raw: unknown) => {
          const decoded = decodeLastBot(raw);
          if (senderPlace(event) === "panel" && Option.isSome(decoded)) lastBot = decoded.value;
        });
        ipcMain.handle(IPC_CHANNELS.browserSpelling, (event) =>
          senderPlace(event) === "panel" ? encodeSpelling({ chosen: spelling }) : null,
        );
        ipcMain.handle(IPC_CHANNELS.setBrowserSpelling, (event, raw: unknown) => {
          const decoded = decodeSpelling(raw);
          if (senderPlace(event) !== "panel" || Option.isNone(decoded)) return null;
          return runPromise(
            settings
              .update((now) => ({ ...now, browserSpelling: decoded.value.chosen }))
              .pipe(
                Effect.map((now) => encodeSpelling({ chosen: now.browserSpelling })),
                Effect.catch((error) =>
                  Effect.as(
                    Effect.logWarning("Keeping the browser's spelling failed", error),
                    encodeSpelling({ chosen: spelling }),
                  ),
                ),
              ),
          );
        });
        ipcMain.handle(IPC_CHANNELS.browserSuggest, (event, raw: unknown) => {
          const decoded = decodeSuggest(raw);
          if (senderPlace(event) === null || Option.isNone(decoded)) return null;
          // The tab typed on is where the person already is: no row offers to go to it.
          const shared = order.flatMap((ref) => {
            const tab = ref === decoded.value.on ? null : tabNow(ref);
            return tab === null || tab.private ? [] : [tab];
          });
          return encodeSuggestions(
            suggestionsFor(
              decoded.value.text,
              decoded.value.complete,
              shared,
              history.history(),
              browser.siteIcon,
            ),
          );
        });
        ipcMain.handle(IPC_CHANNELS.browserHistory, (event, raw: unknown) => {
          const decoded = decodeHistoryRequest(raw);
          if (senderPlace(event) === null || Option.isNone(decoded)) return null;
          return encodeHistoryPage(
            historyPage(history.history(), decoded.value.text, decoded.value.before),
          );
        });
      }),
      () =>
        Effect.sync(() => {
          ipcMain.removeAllListeners(IPC_CHANNELS.browserLink);
          ipcMain.removeHandler(IPC_CHANNELS.browserState);
          ipcMain.removeAllListeners(IPC_CHANNELS.browserPresence);
          ipcMain.removeAllListeners(IPC_CHANNELS.browserLastBot);
          ipcMain.removeHandler(IPC_CHANNELS.browserSpelling);
          ipcMain.removeHandler(IPC_CHANNELS.setBrowserSpelling);
          ipcMain.removeAllListeners(IPC_CHANNELS.browserCommand);
          ipcMain.removeAllListeners(IPC_CHANNELS.browserPlace);
          ipcMain.removeHandler(IPC_CHANNELS.browserSuggest);
          ipcMain.removeHandler(IPC_CHANNELS.browserHistory);
          ipcMain.removeHandler(IPC_CHANNELS.browserPreview);
        }),
    );
    // A page that loads again starts with nothing placed, and knows of no bot on a tab.
    options.main.webContents.on("did-start-navigation", (details) => {
      const pane = panes.get("panel");
      if (pane !== undefined && details.isMainFrame && !details.isSameDocument) {
        pane.placement = NOWHERE;
        draw();
        presence = [];
        lastBot = null;
        runFork(browser.presence([]));
      }
    });
    // Nor does a page that is gone.
    options.main.webContents.on("render-process-gone", () => {
      presence = [];
      lastBot = null;
      runFork(browser.presence([]));
    });

    return {
      browser,
      openFromSystem: (url) => {
        command({ _tag: "open", input: url, private: false, place: "window" }, "window");
        // A window already open comes forward; a new one does as it shows.
        bringForward(panes.get("window")?.window);
      },
      openWindow: openOwnWindow,
      windowOpen: () => panes.has("window"),
      onWindowClosed: (listener) => {
        windowClosed.add(listener);
      },
    };
  });
