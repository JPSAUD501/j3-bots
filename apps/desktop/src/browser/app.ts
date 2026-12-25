// SPDX-License-Identifier: AGPL-3.0-or-later
import { serveHostOnSocket } from "@j3-bots/browser";
import { pointerVerbs } from "@j3-bots/client-runtime/wording";
import {
  BrowserExtensionId,
  BrowserHostError,
  type BrowserPasskey,
  BrowserTabRef,
  type FormKind,
  HTTP_PATHS,
  LANGUAGES,
  MAX_ATTACHMENT_SIZE,
  MAX_PAGE_TITLE_LENGTH,
  type ServerOrigin,
} from "@j3-bots/contracts";
import {
  type AskedImage,
  BrowserAsk,
  type BrowserAskable,
  type BrowserAppId,
  type AskedAbout,
  BrowserLastBot,
  BrowserLink,
  MAX_ASKED_ADDRESS,
  MAX_ASKED_SELECTION,
  BrowserSpelling,
  BrowserConnections,
  BrowserHome,
  BrowserBubblePlacement,
  BrowserStartup,
  BrowserPlacement,
  BrowserPresence,
  type BrowserShortcut,
  BrowserShortcutPressed,
  BrowserStill,
  BrowserTasks,
  BrowserSuggestion,
  BrowserFound,
  BrowserAutofill,
  BrowserScreenshotTaken,
  type ScreenshotTo,
  BrowserContextMenu,
  BrowserSuggestRequest,
  BrowserClipboard,
  type BrowserVisitor,
  BrowserWindowId,
  BrowserDownloadsPage,
  BrowserDownloadsRequest,
  type BrowserWindowKind,
  BrowserHistoryPage,
  BrowserCertificate,
  BrowserTabHistory,
  BrowserHistoryRequest,
  browserShortcutOf,
  type PressedKey,
  shortcutIsReserved,
  shortcutTakesTheKeys,
  type BrowserTabDragOver,
  DesktopBrowserCommand,
  type DesktopBrowserTab,
  type DesktopClosed,
  type DesktopClosedTab,
  type DesktopFormOffer,
  DesktopBrowserState,
  type BrowserSettingsAt,
  type DesktopBrowserWindow,
  type FieldEdit,
  IPC_CHANNELS,
  browserStripRow,
  CONTROLS_ROW,
  MAX_MENU_ROWS,
  type SearchEngine,
  type SiteSettings,
  type MediaArtwork,
  type TabGroupId,
  type TabMedia,
  type TabSelection,
} from "@j3-bots/desktop-bridge";
import {
  BrowserPrinter,
  PrintPreviewPlace,
  PrintPreviewResult,
  PrintRequest,
  type PrintSettings,
} from "@j3-bots/desktop-bridge/print";
import {
  DesktopExtensions,
  ExtensionButtons,
  ExtensionSitesHere,
  ExtensionErrors,
  ExtensionPanelPlacement,
  ExtensionPanelStill,
  ExtensionPress,
  ExtensionPressAsked,
} from "@j3-bots/desktop-bridge/extensions";
import {
  type ScreenshotArea,
  ScreenshotKeep,
  ScreenshotRequest,
  ScreenshotTaken,
} from "@j3-bots/desktop-bridge/screenshot";
import { browserIconArt } from "@j3-bots/design-tokens";
import { desktopIcon, renderAppIcon } from "@j3-bots/design-tokens/raster";
import {
  DEFAULT_READER_LOOK,
  ReaderLook,
  ReaderMark,
  ReaderTextAnswer,
  ReaderTextRequest,
} from "@j3-bots/desktop-bridge/reader";
import { colors } from "@j3-bots/design-tokens";
import { hexColor } from "@j3-bots/design-tokens/raster";
import * as Clock from "effect/Clock";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FiberHandle from "effect/FiberHandle";
import * as FiberMap from "effect/FiberMap";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import {
  app,
  BrowserWindow,
  clipboard,
  ClipboardItem,
  type ContextMenuParams,
  type LoadURLOptions,
  dialog,
  type FileFilter,
  type Input,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  ipcMain,
  type NativeImage,
  nativeImage,
  screen,
  ShareMenu,
  type Session,
  session as electronSession,
  shell,
  systemPreferences,
  type WebContents,
  webContents as allContents,
  WebContentsView,
} from "electron";
import { followFill, type WindowFill } from "../appearance.ts";
import { answerPageless, certificateAsker, replyWith } from "../clientCertificates.ts";
import { electronFetch, electronFetchUpTo } from "../electronFetch.ts";
import { onWayland } from "../displayServer.ts";
import { externalUrl } from "../navigation.ts";
import { endPages, keepsPage, type KeptPage } from "../crash/windows.ts";
import type { Language } from "../language.ts";
import { DesktopSettings, type Settings, type WindowState } from "../settings.ts";
import { checkSpelling } from "../spelling.ts";
import { performEdit } from "../appFields.ts";
import { BROWSER_NAME, browserIconFile, markBrowserWindow } from "../browserLaunch.ts";
import { windowsCommandLine } from "../restart.ts";
import { isDefault } from "../defaultBrowser.ts";
import { readVmpSignature } from "../vmpSignature.ts";
import { commandSender } from "../commands.ts";
import { opensMenuFromKeys, windowWithControls } from "../windowControls.ts";
import { BROWSER_WINDOW_SIZE, openingBounds, POPUP_WINDOW_SIZE } from "../window.ts";
import { addressTyped, pastedText, searchFor } from "./address.ts";
import {
  addressBarOf,
  defaultEngine,
  type AddressBarSettings,
  suggestUrlOf,
  withDefaultEngine,
  withEngine,
  withoutEngine,
} from "./searchEngines.ts";
import { makeAutofillMenu } from "./autofillMenu.ts";
import { makeWindowBubbles, type WindowBubbles } from "./bubbles.ts";
import { makeStatusBubble } from "./statusBubble.ts";
import { kindOfTab, makeCommand, type Sender, zoomPage } from "./commands.ts";
import { makeDownloads } from "./downloads.ts";
import {
  type MenuAsked,
  type PageAction,
  type PageMenuItem,
  type PageMenuLeaf,
  pageMenu,
  type WritingDirection,
} from "./contextMenu.ts";
import {
  type DrawnMenuEntry,
  type DrawnMenuLeaf,
  entriesInOrder,
  fitted,
  rowsOf,
} from "./drawnMenu.ts";
import { lensSearch } from "./lens.ts";
import { artworkOf, mediaOf, type PageMedia, pictureInPictureAt, toggleMediaAt } from "./media.ts";
import { writeDirection, writingDirectionOf } from "./writingDirection.ts";
import { highlightLinkOf } from "./textFragment.ts";
import { makePageReader } from "./reader.ts";
import { savedAs, savedName } from "./files.ts";
import { ISOLATED_WORLD } from "./worlds.ts";
import type { FormOfferShown } from "./forms.ts";
import { qrPng } from "./qrCode.ts";
import { screenshotOf } from "./screenshot.ts";
import { makeDevTools } from "./devTools.ts";
import { type PageProcess, tasksOf } from "./tasks.ts";
import { makePrintPreview, printedOf } from "./printPreview.ts";
import { HISTORY_FILE, HISTORY_FILE_OF_016, historyPage } from "./history.ts";
import {
  mayAsk,
  SUGGEST_BODY_LIMIT,
  SUGGEST_TIMEOUT_MS,
  suggestAddress,
  suggestedIn,
} from "./searchSuggest.ts";
import { suggestionsFor } from "./suggestions.ts";
import { type HistoryStore, makeHistoryStore } from "./historyStore.ts";
import { makeServerBookmarks } from "./serverBookmarks.ts";
import { serveImport } from "./import/importer.ts";
import {
  type DesktopBrowser,
  headedPages,
  type LocalBrowserEvent,
  loaded,
  makeDesktopBrowser,
  type SleepingTab,
} from "./host.ts";
import { siteOrigin } from "./permissions.ts";
import { makeKept } from "./kept.ts";
import { linkToServer, type ServerLink } from "./link.ts";
import { certificateOf, makePageCertificates } from "./certificates.ts";
import { asksToLeave } from "./pageDialogs.ts";
import { makePagePopups, type PopupPlace } from "./pagePopups.ts";
import { makePagePermissions } from "./pagePermissions.ts";
import { hostResolverOf, sameSecureDns } from "./connections.ts";
import type { ExtensionHost, HostTab } from "./extensionApi/loaded.ts";
import { makeExtensions } from "./extensions.ts";
import { framesOf } from "./frames.ts";
import { servePageGestures } from "./pageGestures.ts";
import { servePageKeys } from "./pageKeys.ts";
import { servePageSleep } from "./pageSleep.ts";
import { serveStorePage } from "./storePage.ts";
import { fetchThroughPage } from "./pageFetch.ts";
import { BROWSER_PARTITION, isPdfViewer, pageMayGo } from "./policy.ts";
import {
  type BrowserSession,
  type ClosedKept,
  makeSessionStore,
  SESSION_TABS_KEPT,
  type SessionWindow,
} from "./sessionStore.ts";
import { type OtherWindow, type TabMenuAction, type TabMenuLeaf, tabMenuOf } from "./tabMenu.ts";
import { makeSiteBook } from "./siteStore.ts";
import { memoryLow, pageNeeded, sleepUnused } from "./sleep.ts";
import { type Closed, type ClosedTab, type Crashed, makeStrip, type StripTab } from "./strip.ts";
import type { DesktopTab } from "./tab.ts";
import { historyOf, shownPage, type TabHistory } from "./tabHistory.ts";
import * as TabDrag from "./tabDrag.ts";
import { translatable, translateWay } from "./translate.ts";
import { makeZoomStore } from "./zoomStore.ts";
import { makeWebApps } from "./webApps.ts";
import { makeOtherBrowsers } from "./otherBrowser.ts";
import type { ProtectedMedia } from "./protectedMedia.ts";

// The desktop's browser in the app: it serves the server the main window's
// page is signed in to, and the browser's own windows show its tabs (decision
// 0142): each window's tab in front drawn as a view over its page where the
// page says, or as a still picture while the page lies over it. A window's
// tabs live on while it is put away, hidden, for the bots on them; the window
// opens with them again.

/** Windows, whose restored windows resize from a band at their top (`browserStripRow`). */
const WINDOWS = process.platform === "win32";

const decodeLink = Schema.decodeUnknownOption(BrowserLink);
const decodeRef = Schema.decodeUnknownOption(BrowserTabRef);
const decodeCommand = Schema.decodeUnknownOption(DesktopBrowserCommand);

/** A key as Electron's input gives it, as the browser's shortcuts read one. */
const pressedOf = (input: Input): PressedKey => ({
  key: input.key,
  code: input.code,
  ctrl: input.control,
  meta: input.meta,
  shift: input.shift,
  alt: input.alt,
});
const decodePlacement = Schema.decodeUnknownOption(BrowserPlacement);
const decodeBubble = Schema.decodeUnknownOption(BrowserBubblePlacement);
const decodePanelPlacement = Schema.decodeUnknownOption(ExtensionPanelPlacement);
const encodePanelStill = Schema.encodeSync(ExtensionPanelStill);
const decodeSuggest = Schema.decodeUnknownOption(BrowserSuggestRequest);
const decodeReaderLook = Schema.decodeUnknownOption(ReaderLook);
const encodeReaderLook = Schema.encodeSync(ReaderLook);
const decodeReaderTextRequest = Schema.decodeUnknownOption(ReaderTextRequest);
const encodeReaderText = Schema.encodeSync(ReaderTextAnswer);
const decodeReaderMark = Schema.decodeUnknownOption(ReaderMark);
const decodeHistoryRequest = Schema.decodeUnknownOption(BrowserHistoryRequest);
const encodeHistoryPage = Schema.encodeSync(BrowserHistoryPage);
const decodeDownloadsRequest = Schema.decodeUnknownOption(BrowserDownloadsRequest);
const encodeDownloadsPage = Schema.encodeSync(BrowserDownloadsPage);
const encodeTabHistory = Schema.encodeSync(BrowserTabHistory);
const encodeCertificate = Schema.encodeSync(BrowserCertificate);
const decodePresence = Schema.decodeUnknownOption(BrowserPresence);
const encodeState = Schema.encodeSync(DesktopBrowserState);
const encodeExtensions = Schema.encodeSync(DesktopExtensions);
const encodeExtensionErrors = Schema.encodeSync(ExtensionErrors);
const decodeExtensionId = Schema.decodeUnknownOption(BrowserExtensionId);
const encodeStill = Schema.encodeSync(BrowserStill);
const encodeFound = Schema.encodeSync(BrowserFound);
const encodeScreenshot = Schema.encodeSync(BrowserScreenshotTaken);
const decodeScreenshotRequest = Schema.decodeUnknownOption(ScreenshotRequest);
const encodeScreenshotTaken = Schema.encodeSync(ScreenshotTaken);
const decodeScreenshotKeep = Schema.decodeUnknownOption(ScreenshotKeep);
/** A menu as the window's page takes it, checked first: one it would refuse is drawn nowhere. */
const checkMenu = Schema.decodeUnknownOption(BrowserContextMenu);
const encodeMenu = Schema.encodeSync(BrowserContextMenu);
const encodeAutofill = Schema.encodeSync(BrowserAutofill);

/** The tab's offer to save an address or a card, for the windows, if it is of `kind`. */
const offerOf = (offer: FormOfferShown | null, kind: FormKind): DesktopFormOffer | null =>
  offer === null || offer.kind !== kind
    ? null
    : { id: offer.id, origin: offer.origin, label: offer.label };
const encodeShortcut = Schema.encodeSync(BrowserShortcutPressed);
const encodePrinters = Schema.encodeSync(Schema.Array(BrowserPrinter));
const decodePrintRequest = Schema.decodeUnknownOption(PrintRequest);
const encodePrintResult = Schema.encodeSync(PrintPreviewResult);
const decodePrintPlace = Schema.decodeUnknownOption(PrintPreviewPlace);
const encodeSuggestions = Schema.encodeSync(Schema.Array(BrowserSuggestion));
const encodeClipboard = Schema.encodeSync(BrowserClipboard);

/** The longest text the address bar takes pasted, as long as it takes typed. */
const MAX_PASTED = 8192;

/** Each edit of a field a menu's row makes, on the page whose field is focused. */
const FIELD_EDITS: Readonly<Record<FieldEdit, (contents: WebContents) => void>> = {
  undo: (contents) => contents.undo(),
  cut: (contents) => contents.cut(),
  copy: (contents) => contents.copy(),
  paste: (contents) => contents.paste(),
  delete: (contents) => contents.delete(),
};
const decodeLastBot = Schema.decodeUnknownOption(BrowserLastBot);
const decodeSpelling = Schema.decodeUnknownOption(BrowserSpelling);
const encodePressAsked = Schema.encodeSync(ExtensionPressAsked);
const encodeButtons = Schema.encodeSync(ExtensionButtons);
const encodeSitesHere = Schema.encodeSync(ExtensionSitesHere);
const decodePress = Schema.decodeUnknownOption(ExtensionPress);
const decodeTabId = Schema.decodeUnknownOption(Schema.Int);
const decodeType = Schema.decodeUnknownOption(Schema.String);

/**
 * The text selected in a page, read where the page's own scripts cannot
 * change what it says: its first line, which the find box starts from, as
 * Chrome's does. Never what is in a field, a password's included.
 */
const SELECTED_TEXT = "String(getSelection()).trim().split(/\\r?\\n/)[0] ?? ''";
/** The most of a selection the find box starts from. */
const MAX_SELECTION_FOUND = 256;

const encodeSpelling = Schema.encodeSync(BrowserSpelling);
const decodeConnections = Schema.decodeUnknownOption(BrowserConnections);
const encodeConnections = Schema.encodeSync(BrowserConnections);
const encodeTasks = Schema.encodeSync(BrowserTasks);
const decodeHome = Schema.decodeUnknownOption(BrowserHome);
const encodeHome = Schema.encodeSync(BrowserHome);
const decodeStartup = Schema.decodeUnknownOption(BrowserStartup);
const encodeStartup = Schema.encodeSync(BrowserStartup);
/** An ask as the main window's page takes it, checked first: an address too long for it is none. */
const checkAsk = Schema.decodeUnknownOption(BrowserAsk);
const encodeAsk = Schema.encodeSync(BrowserAsk);

/** How long the page may take to fetch an image the person asks about. */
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
 * The image at `url` as the tab's page fetches it, signed in as the page
 * is; none when it is no image, past a file's size, or cannot be had.
 * Refused, timed out or cut short, the bot is asked with the image's
 * address instead.
 */
const fetchImage = (contents: WebContents, url: string): Effect.Effect<AskedImage | null> =>
  Effect.map(fetchThroughPage(contents, url, MAX_ATTACHMENT_SIZE, IMAGE_FETCH_MS), (fetched) =>
    Option.match(fetched, {
      onNone: () => null,
      onSome: ({ status, type, bytes }) =>
        status < 200 || status > 299 || !type.startsWith("image/") || bytes.length === 0
          ? null
          : { name: imageName(url, type), type, bytes },
    }),
  );

/** How wide a tab's kept picture is, for its preview in the strip: twice the preview's own width. */
const PREVIEW_WIDTH = 480;
/** How long a page shown in front settles after it loads before its picture is kept. */
const PREVIEW_SETTLE_MS = 500;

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

/** How long after a launch its tabs with something to do unseen wait to open: what is in front comes first. */
const WORKING_AFTER = "5 seconds";
/** How long each of them waits for a page to load, its own or another's, before the next opens. */
const WORKING_LOADS = "20 seconds";

/** The longest a browser's window waits for its page to lay out its tab before it shows anyway. */
const REVEAL_WAIT = "5 seconds";

/** Whether a tab on the pages of `history` can go back and forward. */
const waysOf = (history: TabHistory | null) => ({
  canGoBack: history !== null && history.index > 0,
  canGoForward: history !== null && history.index < history.pages.length - 1,
});

/** Whether a site's pages may send the person notifications. */
const allowsNotifications = ({ rules }: SiteSettings) =>
  rules.some(({ permission, decision }) => permission === "notifications" && decision === "allow");

/** Where a window's page has laid nothing out yet. */
const NOWHERE: BrowserPlacement = { bounds: null, devTools: null, covered: false, tab: null };

/** The desktop's browser in the app, as the rest of the app reaches it. */
export interface BrowserApp {
  readonly browser: DesktopBrowser;
  /** Opens `url`, a web link the system handed the app, in a tab of the person's own, in front. */
  readonly openFromSystem: (url: string) => void;
  /** The browser in its windows, as J3 Browser opens it (`openWindow` among the commands). */
  readonly openWindow: () => void;
  /** Opens the installed app `app` in a window of its own (decision 0175), as its shortcut asks. */
  readonly launchApp: (app: BrowserAppId) => void;
  /** The installed apps, by name, the one installed first first. */
  readonly apps: () => ReadonlyArray<{ readonly id: BrowserAppId; readonly name: string }>;
  /** Calls `listener` each time an app is installed or uninstalled. */
  readonly onAppsChanged: (listener: () => void) => void;
  /** Whether one of the browser's windows is open, or on its way. */
  readonly windowOpen: () => boolean;
  /** The browser's open windows, and whether each is a private one. */
  readonly windows: () => ReadonlyArray<{
    readonly window: BrowserWindow;
    readonly private: boolean;
  }>;
  /**
   * Whether the app may quit, as the person has it do: a page that holds work not saved comes in
   * front, its window opened for it, and they may stay on it.
   */
  readonly mayQuit: Effect.Effect<boolean>;
  /** The app stays after all, once it might quit: each page is asked again the next time. */
  readonly stays: Effect.Effect<void>;
  /**
   * Whether an open page holds work not saved, or waits for the person's answer: each page they
   * used is asked, and nothing shows.
   */
  readonly holdsWork: Effect.Effect<boolean>;
  /** Calls `listener` each time the last of the browser's open windows has closed. */
  readonly onWindowClosed: (listener: () => void) => void;
  /**
   * The server the app is signed in to, as the device it is there, while the
   * browser is linked to it: what J3 Link's browsers dial it as.
   */
  readonly serverLink: SubscriptionRef.SubscriptionRef<ServerLink | null>;
  /** Where the person went, which a linked Chrome with its history on brings its visits to. */
  readonly history: HistoryStore;
}

/** One of the browser's windows, while it is open. */
interface Pane {
  /** The window of the strip it shows. */
  readonly id: BrowserWindowId;
  readonly window: BrowserWindow;
  /** The window's own page, which draws what its tabs ask. */
  readonly page: KeptPage;
  placement: BrowserPlacement;
  /** The tab drawn as a still picture while the page covers it. */
  still: BrowserTabRef | null;
  /** How many times a tab was covered here: each covering's own count tells it from a later one. */
  coverings: number;
  /** The tab whose page fills the window, as a video in full screen does. */
  filling: BrowserTabRef | null;
  /**
   * Whether the window is on the person's screen yet. It shows once its page
   * has laid out the tab in front, so its first frame is the browser, never
   * a blank window.
   */
  revealed: boolean;
  /** It was maximized as it last closed, and is again as it shows. */
  readonly maximizes: boolean;
  /** It is maximized now, in full screen too, which leaves it maximized beneath: as its place is kept. */
  maximized: boolean;
  /** Its bubbles over the tab: finding in the page, the zoom, what a site asks, leaving full screen. */
  readonly bubbles: WindowBubbles;
  /** Where its page lays out its side panel (`chrome.sidePanel`), as it last said. */
  panel: ExtensionPanelPlacement | null;
  /**
   * The tab whose page gets the keys as the person comes back to the window:
   * its menu had them as they left to ask a bot about it.
   */
  returnsTo: BrowserTabRef | null;
}

/** Tabs dragged out of a window's strip, until the pointer goes up (decision 0142). */
interface TabDragging {
  /** The tab the pointer holds: of a group dragged by its chip, its first. */
  readonly tab: BrowserTabRef;
  /** Every tab dragged, in order: the tab, with the tabs selected with it. */
  readonly tabs: ReadonlyArray<BrowserTabRef>;
  /** The group dragged whole by its chip, if one is. */
  readonly group: TabGroupId | null;
  /** The window whose page holds the pointer: the one the tabs were dragged out of. */
  readonly source: Pane;
  /** Where each tab was there, in order, for a drag called off. */
  readonly from: ReadonlyArray<{
    readonly ref: BrowserTabRef;
    readonly index: number;
    readonly group: TabGroupId | null;
  }>;
  /** They were every tab of their window: the window itself follows the pointer, as in Chrome. */
  readonly alone: boolean;
  /**
   * Whether the app knows and sets where its windows are; not on Wayland nor
   * in full screen, where only the strip of the window holding the pointer is
   * found, and the tabs get a window of their own as they are let go elsewhere.
   */
  readonly placeable: boolean;
  /** Where in a window the tab goes in the pointer stays, in its page's CSS pixels. */
  readonly anchor: TabDrag.Point;
  /** Where along the tab, or the group's chip, the pointer holds it, in px from its start. */
  readonly grab: number;
  /** Where the window they were dragged out of was, for a drag called off. */
  readonly startedAt: Electron.Rectangle;
  /** The window that follows the pointer with the tabs, while they are in no strip. */
  moving: Pane | null;
  /** The window whose strip the tabs are over, and in, and where along it the pointer is. */
  over: { readonly pane: Pane; readonly x: number } | null;
}

/** How far a new window opens from the one in front of the person, so both show. */
const CASCADE = 32;

/**
 * Serves the desktop's browser for as long as the scope lives. `main` is
 * the main window, whose page links the browser and says who is on its tabs;
 * the browser's own window loads `appOrigin`'s `/browser` with `preload`.
 */
export const serveBrowser = (options: {
  readonly main: BrowserWindow;
  readonly appOrigin: string;
  readonly preload: string;
  /** The script that draws the bots' pointers in the tabs' pages. */
  readonly drawing: string;
  /** Reader mode's script, run in the tabs' pages (`reader.page.ts`). */
  readonly reader: string;
  readonly fromApp: (event: IpcMainEvent | IpcMainInvokeEvent) => boolean;
  /** The server the app keeps, which alone the browser may be linked to. */
  readonly server: Effect.Effect<ServerOrigin | null>;
  /** The server the app keeps, now and as it changes. */
  readonly servers: Stream.Stream<ServerOrigin | null>;
  /** What a window fills with before its page paints, and as the person's look changes. */
  readonly fill: WindowFill;
  /** The language of the app's own words, for a tab's menu and a page's. */
  readonly language: Language;
  /** The app's icon, which a site's notification carries. */
  readonly appIcon: string;
  /**
   * Protected video (decision 0177): a tab of its own waits for it to be set
   * up before its first page, and a page whose protected video fails for
   * its sake is offered another browser.
   */
  readonly protectedMedia: ProtectedMedia;
  /** Whether the app closes with the last of the browser's windows, and every tab with it. */
  readonly closesWithBrowser: () => boolean;
  /**
   * Opens quick access over `over`, the window whose page the person asks a
   * bot about, and answers whether it did: else the main window takes the ask.
   */
  readonly takeAsk: (asked: BrowserAsk, over: BrowserWindow | null) => boolean;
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
    const browserIcon = yield* browserIconFile;
    const userData = app.getPath("userData");
    const scratch = path.join(userData, "browser-files");
    // What a run before left: a bot's files the server never took.
    yield* fs.remove(scratch, { recursive: true, force: true }).pipe(Effect.ignore);
    const runFork = Effect.runForkWith(yield* Effect.context<never>());
    const runPromise = Effect.runPromiseWith(yield* Effect.context<never>());
    const mac = process.platform === "darwin";

    const clock = yield* Clock.Clock;
    // The person's downloads, and the bots' the server does not keep, listed until the person clears them.
    const downloads = yield* makeDownloads({
      file: path.join(userData, "browser-downloads.json"),
      shared: electronSession.fromPartition(BROWSER_PARTITION),
      icon: nativeImage.createFromBuffer(
        Buffer.from(renderAppIcon(desktopIcon(64), browserIconArt)),
      ),
      now: () => clock.currentTimeMillisUnsafe(),
      changed: () => changed(),
    });
    const history = yield* makeHistoryStore(
      path.join(userData, HISTORY_FILE),
      path.join(userData, HISTORY_FILE_OF_016),
    );
    const serverLink = yield* SubscriptionRef.make<ServerLink | null>(null);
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
    // The person's bookmarks, which the server keeps, as the extensions read and change them.
    const bookmarks = yield* makeServerBookmarks({
      links: SubscriptionRef.changes(serverLink),
      refuses: (linked) => refuses(linked.server, linked.token),
    });
    /** The browser's open windows, and those on their way, by the strip each shows. */
    const panes = new Map<BrowserWindowId, Pane>();
    /** Where a browser's window was as it last closed, kept between launches: where a new one opens. */
    let windowPlace = (yield* settings.get).browserWindow;
    /** Where each window put away was as it closed, to open there again. */
    const places = new Map<BrowserWindowId, WindowState>();
    let windowsMade = 0;
    /** The tabs a bot is typing a saved login into, by how many fills run there: each shows as a still. */
    const held = new Map<BrowserTabRef, number>();
    /**
     * The tabs that take the keys back once they are drawn again: a held tab
     * that had them as the hold began, and one a menu over it took them from.
     */
    const refocus = new Set<BrowserTabRef>();
    const strip = makeStrip(
      () => changed(),
      () => BrowserWindowId.make((windowsMade += 1)),
    );
    /** The last picture of each tab, made small, for its preview in the strip. */
    const previews = new Map<BrowserTabRef, string>();
    /**
     * The passkey request each tab's page waits on, as its page last said: the
     * app draws the prompt for one where Chromium draws none. Windows shows
     * its own dialog, so none is drawn there (decision 0145).
     */
    const passkeys = new Map<BrowserTabRef, BrowserPasskey>();
    const drawsPasskeys = process.platform !== "win32";
    /**
     * The tabs whose page arrived while their view was hidden, until it is drawn: a hidden
     * view's capture gives what it drew last, which is not that page, or none.
     */
    const unseen = new Set<BrowserTabRef>();
    /** The tabs whose page changed its title out of sight, as one that counts new messages does. */
    const retitled = new Set<BrowserTabRef>();
    /** The tabs whose picture is taken once their page settles. */
    const settling = yield* FiberMap.make<BrowserTabRef>();
    /** The audio and video of each tab's page, once some has played there. */
    const media = new Map<BrowserTabRef, PageMedia>();
    /** The tabs whose media is being read again, as some starts or stops. */
    const mediaReads = yield* FiberMap.make<BrowserTabRef>();
    /** Each tab's media read again, as the media list asks while it shows where each is. */
    const mediaReaders = new Map<BrowserTabRef, () => void>();
    /** The artwork each tab's page names for what plays, as it was last asked for; drawn, once it is. */
    const artworkAsked = new Map<BrowserTabRef, string>();
    const artworks = new Map<BrowserTabRef, MediaArtwork>();
    /** The tabs whose artwork is being fetched and drawn. */
    const artworkReads = yield* FiberMap.make<BrowserTabRef>();
    /** Forgets what `ref`'s page played: it went to another page, or closed. */
    const forgetMedia = (ref: BrowserTabRef) => {
      runFork(FiberMap.remove(mediaReads, ref));
      runFork(FiberMap.remove(artworkReads, ref));
      media.delete(ref);
      artworkAsked.delete(ref);
      artworks.delete(ref);
    };
    /**
     * Draws the artwork at `src` for `ref`'s media, once: apart from the media's
     * reads, which come each second while the list is open and would cut a
     * slow one short. Empty `src` takes it away.
     */
    const wantArtwork = (ref: BrowserTabRef, contents: WebContents, src: string) => {
      if (artworkAsked.get(ref) === src) return;
      artworkAsked.set(ref, src);
      artworks.delete(ref);
      if (src === "") {
        runFork(FiberMap.remove(artworkReads, ref));
        return;
      }
      runFork(
        FiberMap.run(
          artworkReads,
          ref,
          Effect.map(artworkOf(contents, src), (drawn) => {
            if (artworkAsked.get(ref) !== src || Option.isNone(drawn)) return;
            artworks.set(ref, drawn.value);
            changed();
          }),
        ).pipe(Effect.asVoid),
      );
    };
    /** `ref`'s media as its window shows it. */
    const tabMedia = (ref: BrowserTabRef): TabMedia | null => {
      const read = media.get(ref);
      if (read === undefined) return null;
      const { playing, video, title, artist, position } = read;
      return { playing, video, title, artist, position, artwork: artworks.get(ref) ?? null };
    };
    /** Reader mode, run in the tabs' pages. */
    const pageReader = makePageReader(
      yield* Effect.cached(
        fs
          .readFileString(options.reader)
          .pipe(
            Effect.catch((error) =>
              Effect.as(Effect.logWarning("Reader mode has no script to run", error), null),
            ),
          ),
      ),
    );
    /** How reader mode's articles look, as a browser window last said: the same in every tab, kept between launches. */
    const readerLook = yield* makeKept(
      path.join(userData, "browser-reader.json"),
      ReaderLook,
      DEFAULT_READER_LOOK,
    );
    /** The tabs whose page reads as an article: true while the tab shows the article. */
    const reading = new Map<BrowserTabRef, boolean>();
    /** The tabs whose page is being asked whether it reads as an article. */
    const readerChecks = yield* FiberMap.make<BrowserTabRef>();
    /**
     * Each tab's turn to show or take away its article, one change at a time:
     * a bot's step waits out one under way, as the article taken away as the
     * bot came on, or shown as the person asked just before.
     */
    const readerTurns = new Map<BrowserTabRef, Semaphore.Semaphore>();
    const readerTurn = (ref: BrowserTabRef) => {
      const held = readerTurns.get(ref);
      if (held !== undefined) return Semaphore.withPermit(held);
      const made = Semaphore.makeUnsafe(1);
      readerTurns.set(ref, made);
      return Semaphore.withPermit(made);
    };
    /** What hears that the last of the browser's open windows has closed. */
    const windowClosed = new Set<() => void>();

    /**
     * The page's address as `ref` shows it: a pop-up's blank page is its own, which the page that
     * opened it may have written, and any other tab's is a new tab's.
     */
    const pageUrl = (ref: BrowserTabRef, contents: WebContents) => {
      const id = strip.windowOf(ref);
      return id !== undefined && strip.isPopup(id) ? contents.getURL() : shownUrl(contents);
    };
    /** The open window that shows `ref`'s strip, if it is open. */
    const paneOf = (ref: BrowserTabRef): Pane | undefined => {
      const id = strip.windowOf(ref);
      return id === undefined ? undefined : panes.get(id);
    };
    /** The open window the person used last: the focused one, while one is. */
    const lastPane = (): Pane | undefined => {
      for (const id of strip.byUse()) {
        const pane = panes.get(id);
        if (pane !== undefined && !pane.window.isDestroyed()) return pane;
      }
      return undefined;
    };
    /** The open window of the browser the person used last, not an app's or a pop-up. */
    const lastBrowserPane = (): Pane | undefined => {
      for (const id of strip.byUse()) {
        const pane = panes.get(id);
        if (pane !== undefined && !pane.window.isDestroyed() && !strip.holdsOne(id)) return pane;
      }
      return undefined;
    };
    /** The window a tab the person opens from elsewhere goes to: the shared one used last, or a new one. */
    const personWindow = () => strip.lastUsed("shared") ?? strip.newWindow("shared");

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

    /** Whether the person has `ref` in front of them: in front of its window, open on their screen. */
    const inSight = (ref: BrowserTabRef) => {
      const pane = paneOf(ref);
      return (
        pane !== undefined &&
        strip.front(pane.id) === ref &&
        pane.placement.bounds !== null &&
        onScreen(pane.window)
      );
    };
    // How the app looks sites' names up (decision 0161), as the person chose.
    let connections = (yield* settings.get).browserConnections;
    app.configureHostResolver(hostResolverOf(connections.secureDns));
    yield* settings.changes.pipe(
      Stream.map((now) => now.browserConnections),
      Stream.runForEach((chosen) =>
        Effect.sync(() => {
          if (!sameSecureDns(chosen.secureDns, connections.secureDns))
            app.configureHostResolver(hostResolverOf(chosen.secureDns));
          connections = chosen;
        }),
      ),
      Effect.forkScoped,
    );

    const permissions = makePagePermissions({
      shared: yield* makeSiteBook(path.join(userData, "browser-sites.json")),
      tabOf: (contents) => browser.tabOf(contents),
      askedIn: (ref) => browser.askedIn(ref),
      inSight,
      changed: () => changed(),
      toTab: (ref) => show(ref),
      appIcon: options.appIcon,
    });
    /** The windows the tabs' pages were not let open. */
    const popups = makePagePopups({
      allowed: (page) => permissions.allows(page, page.contents.getURL(), "popups"),
      changed: () => changed(),
    });
    /** The certificate errors of the tabs' pages, and the ones the person went past. */
    const certificates = makePageCertificates({ changed: () => changed(), runFork });

    /** The sites the person installed as apps (decision 0175). */
    const webApps = yield* makeWebApps({ userData, changed: () => changed() });
    // Another browser for a page whose protected video cannot play here (decision 0177).
    const otherBrowsers = yield* makeOtherBrowsers({
      protectedMedia: options.protectedMedia.state,
      signature: yield* readVmpSignature(app.isPackaged ? process.resourcesPath : null),
      appIsDefault: isDefault(),
      changed: () => changed(),
    });
    /** What hears that an app was installed or uninstalled. */
    const appsChanged = new Set<() => void>();
    const tellAppsChanged = () => {
      for (const listener of appsChanged) listener();
    };

    /**
     * A tab an extension opens (`chrome.tabs.create`), the person's, at `url` or blank: in
     * `window`, or the one used last, at `index` there or beside its tab in front.
     */
    const openForExtension = Effect.fn("DesktopBrowser.openForExtension")(function* (asked: {
      readonly url: string | null;
      readonly active: boolean;
      readonly window: BrowserWindowId | null;
      readonly index: number | "last" | null;
    }): Effect.fn.Return<WebContents, BrowserHostError> {
      const { url } = asked;
      if (url !== null && !pageMayGo(url))
        return yield* new BrowserHostError({
          reason: "refused",
          detail: "A tab cannot open that address.",
        });
      const tab = yield* browser.openForPerson({ private: false });
      const into = asked.window ?? personWindow();
      strip.openedByPerson(tab.ref, "shared", strip.front(into), into);
      // `into` may not take it, an app's window: the index is of the window it went to.
      const placed = strip.windowOf(tab.ref);
      if (asked.index !== null && placed !== undefined)
        strip.move(
          tab.ref,
          asked.index === "last" ? strip.order(placed).length : asked.index,
          null,
        );
      if (asked.active) show(tab.ref);
      else changed();
      if (url !== null) {
        tab.go(url, () => void tab.contents.loadURL(url).catch(() => undefined));
      }
      return tab.contents;
    });
    /** The windows the extensions see: the shared ones, as a private window's tabs are none of theirs. */
    const sharedWindows = () => strip.windows().filter((id) => strip.kindOf(id) === "shared");
    /** The tabs an extension asked to keep from sleeping. */
    const keptAwake = new Set<BrowserTabRef>();
    /** The browser as the extensions act on it (decision 0178): the shared tabs, the windows, and the person's commands. */
    const extensionHost: ExtensionHost = {
      tabs: () =>
        sharedWindows().flatMap((window) =>
          strip.order(window).flatMap((ref): ReadonlyArray<HostTab> => {
            const at = strip.at(ref);
            if (at === undefined) return [];
            const place = {
              ref,
              window,
              pinned: at.pinned,
              group: at.group,
              autoDiscardable: !keptAwake.has(ref),
            };
            const asleep = browser.asleep(ref);
            if (asleep !== undefined) {
              const { url, title, muted } = asleep;
              const page = {
                _tag: "asleep",
                url,
                title,
                muted,
                ...waysOf(headedPages(asleep)),
              } as const;
              return [{ ...place, id: asleep.pageId, page, zoom: zooms.of(url) / 100 }];
            }
            const tab = browser.tab(ref);
            if (tab === undefined || tab.private || tab.contents.isDestroyed()) return [];
            const { contents } = tab;
            return [
              {
                ...place,
                id: contents.id,
                page: { _tag: "awake", contents } as const,
                zoom: contents.getZoomFactor(),
              },
            ];
          }),
        ),
      groups: () =>
        strip
          .windows()
          .flatMap((window) => strip.groups(window).map((group) => ({ group, window }))),
      setAutoDiscardable: (ref, may) => {
        if (may) keptAwake.delete(ref);
        else keptAwake.add(ref);
      },
      groupTabs: (refs, into, window) => {
        // Those of another window come over first, last of it, as in Chrome: its tab in front stays.
        const front = strip.front(window);
        for (const ref of refs) if (strip.windowOf(ref) !== window) strip.moveTo(ref, window, null);
        if (front !== null && strip.front(window) !== front) strip.put(front);
        const order = strip.order(window);
        let group = into;
        for (const ref of refs.toSorted((a, b) => order.indexOf(a) - order.indexOf(b))) {
          group = strip.group(ref, group);
          if (group === null) break;
        }
        changed();
        return group;
      },
      moveGroup: (id, window, index) => {
        // As Chrome's `tabGroups.move`, the window it goes to keeps its tab in front, where the
        // person's drag brings the group's forward.
        const front = strip.front(window);
        strip.moveGroup(id, window, index);
        if (front !== null && strip.front(window) !== front) strip.put(front);
        changed();
      },
      front: (window) => strip.front(window),
      windows: () =>
        sharedWindows().map((id) => {
          const window = panes.get(id)?.window;
          return { id, window: window === undefined || window.isDestroyed() ? null : window };
        }),
      lastFocused: () => strip.lastUsed("shared"),
      windowOfView: (contents) => {
        for (const pane of panes.values())
          if (
            !pane.window.isDestroyed() &&
            pane.window.contentView.children.some(
              (view) => view instanceof WebContentsView && view.webContents === contents,
            )
          )
            return pane.id;
        return null;
      },
      command: (asked, window) => command(asked, window ?? "main"),
      openTab: (asked) => runPromise(openForExtension(asked)),
      openWindow: async ({ urls, focused }) => {
        const into = strip.newWindow("shared");
        const opened: Array<WebContents> = [];
        for (const url of urls.length === 0 ? [null] : urls)
          opened.push(
            await runPromise(openForExtension({ url, active: false, window: into, index: null })),
          );
        const first = opened[0] === undefined ? undefined : browser.tabOf(opened[0]);
        if (first !== undefined && focused) show(first.ref);
        return into;
      },
      bringToFront: (ref) => {
        const id = strip.windowOf(ref);
        const botOn = browser.asleep(ref)?.automated ?? browser.tab(ref)?.automated() ?? true;
        if (id === undefined || botOn) return false;
        if (strip.front(id) !== ref) show(ref);
        return true;
      },
      closeTab: (ref) => closeTabs([ref]),
      wake: (ref) =>
        runPromise(
          Effect.andThen(browser.wake(ref), () => {
            const tab = browser.tab(ref);
            return tab === undefined
              ? Effect.fail(new BrowserHostError({ reason: "no-tab" }))
              : Effect.succeed(tab.contents);
          }),
        ),
      navigate: ({ ref }, url) =>
        runFork(
          Effect.andThen(browser.personUsed(ref), browser.wake(ref, { url })).pipe(
            Effect.map((went) => {
              const tab = went ? undefined : browser.tab(ref);
              if (tab === undefined || tab.contents.isDestroyed()) return;
              tab.go(url, () => void tab.contents.loadURL(url).catch(() => undefined));
            }),
            Effect.catch((error) => Effect.logWarning("A tab did not open again", error)),
          ),
        ),
      mayGo: pageMayGo,
    };
    /**
     * Has `window`'s page press `extension`'s button on its tab in front. The extension's own ask
     * for its popup (`chrome.action.openPopup`) holds only while the person is in that window;
     * the person's, from the page's menu, always does. Answers whether it was asked.
     */
    const pressAsked = (
      extension: BrowserExtensionId,
      by: ExtensionPressAsked["by"],
      window: BrowserWindow | undefined,
    ): boolean => {
      if (window === undefined || window.isDestroyed()) return false;
      if (by === "extension" && !window.isFocused()) return false;
      window.webContents.send(
        IPC_CHANNELS.browserExtensionPress,
        encodePressAsked({ extension, by }),
      );
      return true;
    };
    /**
     * Runs the extensions' commands `pressed` is, with `contents` in front of
     * `window` (decision 0179): an extension's keys come before the page's
     * and the browser's own, as Chrome gives them, but only on a shared tab,
     * which they run in. Answers whether any ran.
     */
    const extensionKeys = (
      pressed: PressedKey,
      contents: WebContents | undefined,
      window: BrowserWindow | undefined,
    ): boolean => {
      const tab =
        contents === undefined || contents.isDestroyed() ? null : extensions.tabId(contents);
      if (tab === null) return false;
      const commands = extensions.commandsOf(pressed);
      for (const each of commands) {
        if (each.action) pressAsked(each.extension, "person", window);
        else extensions.runCommand(each.extension, each.command, tab);
      }
      return commands.length > 0;
    };
    /** The app's windows that draw the browser: the main window, and each of the browser's open. */
    const pagesNow = (): ReadonlyArray<{
      readonly window: BrowserWindow;
      readonly here: BrowserWindowId | null;
    }> => [
      { window: options.main, here: null },
      ...[...panes.values()].map((pane) => ({ window: pane.window, here: pane.id })),
    ];

    // The extensions of the shared tabs (decision 0129), loaded before any of their pages.
    const extensions = yield* makeExtensions({
      shared: electronSession.fromPartition(BROWSER_PARTITION),
      host: extensionHost,
      data: {
        bookmarks,
        bookmarkTitles: () => {
          const words = options.language.i18n();
          return {
            bar: words.t("desktopBrowser.library.bar"),
            other: words.t("desktopBrowser.library.other"),
          };
        },
        history,
        downloads,
        // Over the window the person used last, as the extension's ask comes from no tab.
        confirmKeep: async (name, extension) => {
          const words = options.language.i18n();
          const asking = {
            type: "warning" as const,
            message: words.t("desktopBrowser.downloads.dangerFile"),
            detail: words.t("desktopBrowser.downloads.extensionKeeps", {
              extension: extension.name,
              name,
            }),
            buttons: [
              words.t("desktopBrowser.downloads.keep"),
              words.t("desktopBrowser.downloads.cancel"),
            ],
            // Cancel is the default: an Enter meant for the page never keeps the file.
            defaultId: 1,
            cancelId: 1,
            noLink: true,
          };
          const window = lastPane()?.window;
          const { response } =
            window === undefined || window.isDestroyed()
              ? await dialog.showMessageBox(asking)
              : await dialog.showMessageBox(window, asking);
          return response === 0;
        },
        clearCache: ({ origins, excludeOrigins }) =>
          electronSession.fromPartition(BROWSER_PARTITION).clearData({
            dataTypes: ["cache"],
            ...(origins === undefined ? {} : { origins: [...origins] }),
            ...(excludeOrigins === undefined ? {} : { excludeOrigins: [...excludeOrigins] }),
          }),
        changed: () => changed(),
      },
      preload: path.join(path.dirname(options.preload), "extensionApi.cjs"),
      userData,
      language: options.language,
      browserWindow: () => lastPane()?.window,
      // Only in the window the person used last: an extension's ask brings nothing up over another.
      popupAsked: (extension) => pressAsked(extension, "extension", lastPane()?.window),
      changed: () => extensionsChanged(),
      buttonsChanged: () => {
        for (const { window } of pagesNow())
          if (!window.isDestroyed())
            window.webContents.send(IPC_CHANNELS.browserExtensionButtonsChanged);
      },
      panelsChanged: () => changed(),
      panelStill: (window, still) => {
        if (!window.isDestroyed())
          window.webContents.send(IPC_CHANNELS.browserExtensionPanelStill, encodePanelStill(still));
      },
    });
    // The Chrome Web Store's install button, where extensions run (decision 0129).
    if (extensions.state().unavailable === null)
      yield* serveStorePage({
        shared: electronSession.fromPartition(BROWSER_PARTITION),
        preload: path.join(path.dirname(options.preload), "storePage.cjs"),
        extensions,
      });

    // A tab's page hears the browser's shortcuts first, as in Chrome.
    const pageKeys = yield* servePageKeys({
      preload: path.join(path.dirname(options.preload), "pageKeys.cjs"),
    });
    // What the page of a tab keeps across the tab's sleep.
    const pageSleep = yield* servePageSleep({
      preload: path.join(path.dirname(options.preload), "pageSleep.cjs"),
    });
    // The person's swipes between pages, and a Mac mouse's back and forward buttons.
    const pageGestures = yield* servePageGestures({
      preload: path.join(path.dirname(options.preload), "pageGestures.cjs"),
      ways: (contents) => {
        const tab = browser.tabOf(contents);
        // Never for a bot: its scrolling past a page's edge takes the tab nowhere.
        if (tab === undefined || tab.botLed()) return null;
        const { navigationHistory } = contents;
        return { back: navigationHistory.canGoBack(), forward: navigationHistory.canGoForward() };
      },
      go: (contents, way) => {
        const tab = browser.tabOf(contents);
        const id = tab === undefined ? undefined : strip.windowOf(tab.ref);
        if (tab !== undefined && id !== undefined) command({ _tag: way, tab: tab.ref }, id);
      },
    });

    const browser = yield* makeDesktopBrowser({
      pointerVerbs: () => pointerVerbs(options.language.i18n()),
      permissions: {
        prepare: permissions.prepare,
        // A page loads again without what a bot may not have, and fails on a certificate error.
        automation: (tab, automated) =>
          Effect.andThen(
            permissions.automation(tab, automated),
            certificates.automation(tab, automated),
          ),
        asking: permissions.asking,
      },
      mayOpen: popups.mayOpen,
      unsecured: (page, url) => permissions.allows(page, url, "unsecured"),
      pagesReady: options.protectedMedia.settled,
      pageSize: (ref) => pageRoom(ref),
      // From before the page's first load, which may be of a tab that wakes.
      pageComing: (page) => {
        certificates.watch(page);
        // A site asks for a certificate of the person's: they choose, as Chrome asks, where
        // Electron would send the first one there is.
        page.contents.on("select-client-certificate", (asked, hostAndPort, offered, send) => {
          asked.preventDefault();
          const site = certificateAsker(hostAndPort);
          permissions.chooseCertificate(page, site, offered, (reply) => replyWith(send, reply));
        });
      },
      pageSleep,
      // A bot sees and acts on the page itself: the article over it goes before the bot's step.
      driving: (tab) => Effect.suspend(() => leaveReader(tab.ref, tab.contents)),
      // A card is filled once the person says so here: with Touch ID where this Mac has it, or
      // in a question over the window that shows the tab.
      confirmCard: (ref, label) =>
        Effect.promise(async () => {
          const words = options.language.i18n();
          if (process.platform === "darwin" && systemPreferences.canPromptTouchID())
            return systemPreferences
              .promptTouchID(words.t("desktopBrowser.cards.touchId", { card: label }))
              .then(
                () => true,
                () => false,
              );
          const asking = {
            type: "question" as const,
            message: words.t("desktopBrowser.cards.confirm"),
            detail: label,
            buttons: [
              words.t("desktopBrowser.cards.confirm.fill"),
              words.t("desktopBrowser.cards.confirm.cancel"),
            ],
            // Cancel is the default, so an Enter meant for the list never fills the card.
            defaultId: 1,
            cancelId: 1,
            noLink: true,
          };
          const window = windowOf(ref);
          const { response } =
            window === null
              ? await dialog.showMessageBox(asking)
              : await dialog.showMessageBox(window, asking);
          return response === 0;
        }),
      sessionReady: (session) => {
        pageKeys.prepare(session);
        pageSleep.prepare(session);
        pageGestures.prepare(session);
      },
      // Where extensions cannot run, the server follows none from here and hands here no change.
      ...(extensions.state().unavailable === null
        ? {
            storeExtensions: {
              held: extensions.storeExtensions,
              change: extensions.change,
              card: extensions.card,
            },
          }
        : {}),
      extensions: { readExtensions: extensions.read, extensionSite: extensions.site },
      // On Wayland no window is out of the person's sight: the tabs no window
      // shows wait hidden in one of the app's on their screen.
      ...(onWayland()
        ? {
            onScreen: () =>
              [options.main, ...[...panes.values()].map((pane) => pane.window)].filter(onScreen),
          }
        : {}),
      scratch,
      drawing: options.drawing,
      downloads: {
        person: downloads.person,
        bot: downloads.bot,
        folder: () => downloads.settings().folder,
        handedOver: downloads.handedOver,
        privateEnded: downloads.forgetPrivate,
      },
    }).pipe(Effect.orDie);
    // Electron ties a download the app begins, as Save link as… does, to no page: its site asks
    // the person in the tab they began it in.
    yield* Effect.acquireRelease(
      Effect.sync(() =>
        answerPageless((site, offered, reply) => {
          const ref = downloads.askedIn(site);
          const tab = ref === null ? undefined : browser.tab(ref);
          // Chromium sends what was chosen in the tab's partition with no event: with one, the
          // request is another partition's, as a private window's worker.
          if (tab === undefined || permissions.certificateChosen(tab, site)) return false;
          permissions.chooseCertificate(tab, site, offered, reply);
          return true;
        }),
      ),
      (stop) => Effect.sync(stop),
    );

    const zooms = yield* makeZoomStore(path.join(userData, "browser-zoom.json"));

    // The language the main window's page shows, which the pages' menus speak, and the
    // spelling follows until the person picks its languages.
    const i18n = () => options.language.i18n();

    // -----------------------------------------------------------------------
    // The person's saved addresses, listed under the field they are in

    let autofillAsks = 0;
    /** The open window that shows `ref`, while it is not closing. */
    const windowOf = (ref: BrowserTabRef) => {
      const pane = paneOf(ref);
      return pane === undefined || pane.window.isDestroyed() ? null : pane.window;
    };
    const autofill = makeAutofillMenu({
      window: windowOf,
      tab: (ref) => {
        const tab = browser.tab(ref);
        return tab === undefined || tab.contents.isDestroyed()
          ? null
          : { view: tab.view, contents: tab.contents };
      },
      uiZoom: (ref) => windowOf(ref)?.webContents.getZoomFactor() ?? 1,
      label: (kind) =>
        i18n().t(
          kind === "card"
            ? "desktopBrowser.cards.list"
            : kind === "login"
              ? "desktopBrowser.logins.list"
              : kind === "newPassword"
                ? "desktopBrowser.logins.suggested.list"
                : "desktopBrowser.addresses.list",
        ),
      picked: (ask, tab, row) => tellAutofill({ _tag: "picked", ask, tab, row }),
      mintId: () => `autofill-${(autofillAsks += 1)}`,
      afterNow: (then) => runFork(Effect.andThen(Effect.yieldNow, Effect.sync(then))),
    });
    // A link's address at the foot of the page, as the pointer is on the link (statusBubble.ts).
    const statusBubble = makeStatusBubble({
      window: windowOf,
      place: (ref) => {
        const tab = browser.tab(ref);
        const pane = paneOf(ref);
        if (tab === undefined || pane === undefined || pane.window.isDestroyed()) return null;
        return strip.front(pane.id) === ref && tab.view.getVisible() ? tab.view.getBounds() : null;
      },
      uiZoom: (ref) => windowOf(ref)?.webContents.getZoomFactor() ?? 1,
    });
    /** Tells the page of the window that shows the tab of a field's ask, or of the row picked for it. */
    const tellAutofill = (autofilled: BrowserAutofill) => {
      windowOf(autofilled.tab)?.webContents.send(
        IPC_CHANNELS.browserAutofill,
        encodeAutofill(autofilled),
      );
    };

    // The browser's home, as the person set it in Settings → Browser.
    let home = (yield* settings.get).browserHome;
    // Caret browsing, which F7 turns on or off in every tab.
    let caret = (yield* settings.get).browserCaret;

    let spelling = (yield* settings.get).browserSpelling;
    /** Where the developer tools open, and their docked size, as the person left them. */
    let devToolsKept = (yield* settings.get).browserDevTools;
    const keepDevTools = (kept: typeof devToolsKept) => {
      devToolsKept = kept;
      runFork(
        settings
          .update((now) => ({ ...now, browserDevTools: kept }))
          .pipe(
            Effect.catch((error) =>
              Effect.logWarning("Keeping where the developer tools are failed", error),
            ),
          ),
      );
    };
    const devTools = makeDevTools({ changed: () => changed() });
    const shared = electronSession.fromPartition(BROWSER_PARTITION);
    /** Checks spelling in `session` in the languages chosen, or none. */
    const spellIn = (session: Session) => checkSpelling(session, spelling ?? [i18n().locale]);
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

    /** What the main window's page last said: who is on each tab, and the bot it showed last, or one asked since. */
    let presence: BrowserPresence = [];
    let lastBot: BrowserLastBot = null;
    /** The bot a page's menu offers to ask: the one on the tab, most recent first, else the last one shown or asked. */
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

    /** The last run's windows are back, or among what was closed: what is open is all there is. */
    let lastRunBack = false;
    /** The shared tabs open now, those asleep too, as the next launch opens them again. */
    const sessionNow = (): BrowserSession | null => {
      if (!lastRunBack) return null;
      let room = SESSION_TABS_KEPT;
      // A private window leaves nothing to open again.
      const windows = strip
        .byUse()
        .toReversed()
        .filter((id) => strip.kindOf(id) === "shared")
        .flatMap((id) => {
          // An app's window closes with its tab, and opens again from the app (decision 0175); a
          // pop-up is its opener's, which is gone.
          if (strip.holdsOne(id)) return [];
          const tabs = strip
            .order(id)
            .flatMap((ref) => {
              const tab = browser.tab(ref);
              const at = strip.at(ref);
              // A tab whose page crashed opens again with the pages it had.
              if (at !== undefined && at.crashed !== null) {
                if (at.url === "") return [];
                return [
                  {
                    ref,
                    url: at.url.slice(0, 8192),
                    history: at.crashed.history,
                    icon: browser.siteIcon(at.url),
                    internal: null,
                    automated: false,
                    pinned: at.pinned,
                    group: at.group,
                    muted: false,
                    device: null,
                  },
                ];
              }
              if (at === undefined) return [];
              const asleep = browser.asleep(ref);
              if (asleep !== undefined) {
                const internal = asleep.url === "" ? at.internal : null;
                if (asleep.url === "" && internal === null) return [];
                return [
                  {
                    ref,
                    url: asleep.url.slice(0, 8192),
                    history: asleep.history,
                    icon: asleep.icon,
                    internal,
                    automated: asleep.automated,
                    pinned: at.pinned,
                    group: at.group,
                    muted: asleep.muted,
                    device: browser.heardBy(ref),
                  },
                ];
              }
              if (tab === undefined || tab.contents.isDestroyed()) return [];
              const url = shownUrl(tab.contents).slice(0, 8192);
              // The app's own page the tab shows, as the tab shows it: on its blank page alone.
              const internal = url === "" ? at.internal : null;
              // A new tab that never went anywhere leaves nothing to open again, as in Chrome.
              if (url === "" && internal === null) return [];
              return [
                {
                  ref,
                  url,
                  history: historyOf(tab.contents),
                  icon: browser.icon(ref),
                  internal,
                  automated: tab.automated(),
                  pinned: at.pinned,
                  group: at.group,
                  muted: tab.contents.isAudioMuted(),
                  device: browser.heardBy(ref),
                },
              ];
            })
            .slice(0, room);
          room -= tabs.length;
          // A window with no tab that went anywhere leaves nothing to open.
          if (tabs.length === 0) return [];
          const front = strip.front(id);
          const kept = new Set(tabs.flatMap((tab) => (tab.group === null ? [] : [tab.group])));
          return [
            {
              tabs,
              groups: strip.groups(id).filter((group) => kept.has(group.id)),
              front: front !== null && tabs.some((tab) => tab.ref === front) ? front : null,
              place: placeOf(id),
              name: strip.nameOf(id),
            },
          ];
        });
      // What can be opened again, but the windows put away, which come back with their tabs.
      const keptTab = (tab: ClosedTab): ClosedTab => ({ ...tab, url: tab.url.slice(0, 8192) });
      const closed = strip.recentlyClosed("shared").flatMap((entry): ReadonlyArray<ClosedKept> => {
        switch (entry.kind) {
          case "tab": {
            const index = Math.min(SESSION_TABS_KEPT, entry.index);
            return [{ _tag: "tab", index, group: entry.group, tab: keptTab(entry.tab) }];
          }
          case "group": {
            const index = Math.min(SESSION_TABS_KEPT, entry.index);
            return [{ _tag: "group", index, group: entry.group, tabs: entry.tabs.map(keptTab) }];
          }
          case "window":
            return [];
          case "earlier":
            return [{ _tag: "window", window: entry.kept }];
        }
      });
      return { windows, closed };
    };
    const tabsKept = yield* makeSessionStore(
      path.join(userData, "browser-session.json"),
      sessionNow,
    );
    /**
     * What the browser shows as the app starts (`BrowserStartup`), as the
     * person last chose it; read once, as the launch it is for begins.
     */
    let startup = (yield* settings.get).browserStartup;
    /** The last run's windows open again as they were, rather than kept among what was closed. */
    const continuing = startup._tag === "continue";
    /** The browser opened since the app started: the pages it starts on are behind it. */
    let started = false;
    /** The app is quitting: a window held back to save its place lets the quit go on after. */
    let appQuitting = false;

    // -----------------------------------------------------------------------
    // What the windows show

    /** Keeps `image` as the picture of `ref`'s page, for its preview; an empty one keeps the last. */
    const keepPreview = (ref: BrowserTabRef, image: NativeImage) => {
      if (image.isEmpty() || strip.at(ref) === undefined) return;
      const { width } = image.getSize();
      const small = width > PREVIEW_WIDTH ? image.resize({ width: PREVIEW_WIDTH }) : image;
      previews.set(ref, `data:image/jpeg;base64,${small.toJPEG(80).toString("base64")}`);
    };

    /**
     * Whether `ref`'s page is drawn as a view now, in front of its window on screen: not the app's
     * own page, a new tab's or one that failed, drawn by the window in its place.
     */
    const drawn = (ref: BrowserTabRef) => {
      const tab = browser.tab(ref);
      const pane = paneOf(ref);
      return (
        pane !== undefined &&
        tab !== undefined &&
        strip.front(pane.id) === ref &&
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

    const passkeyOf = (ref: BrowserTabRef): DesktopBrowserTab["passkey"] => {
      const passkey = passkeys.get(ref);
      return drawsPasskeys && passkey?.status === "waiting"
        ? { use: passkey.use, site: passkey.site }
        : null;
    };

    /** A tab with no page, as the windows draw it: its place, its address and its title. */
    const pagelessNow = (ref: BrowserTabRef, at: StripTab, address: string, title: string) => {
      const url = shown(address).slice(0, 8192);
      const id = strip.windowOf(ref);
      return {
        ref,
        url,
        title: title.slice(0, 1024),
        loading: false,
        waiting: false,
        canGoBack: false,
        canGoForward: false,
        zoom: 100,
        private: id !== undefined && strip.kindOf(id) === "private",
        held: false,
        pending: null,
        failed: null,
        unsafe: false,
        crashed: false,
        asleep: false,
        internal: null,
        pinned: at.pinned,
        group: at.group,
        audible: false,
        muted: false,
        media: null,
        reader: "unavailable",
        devTools: null,
        icon: url === "" ? null : browser.siteIcon(url),
        asking: null,
        using: [],
        site: null,
        botOn: false,
        loginOffer: null,
        signIn: null,
        dialog: null,
        formOffer: null,
        cardOffer: null,
        passkey: null,
        extensionTab: null,
        webApp: null,
        otherBrowser: null,
        blockedPopups: [],
      } satisfies DesktopBrowserTab;
    };
    const crashedNow = (ref: BrowserTabRef, at: StripTab, crashed: Crashed): DesktopBrowserTab => ({
      ...pagelessNow(ref, at, at.url, crashed.title),
      crashed: true,
    });
    /** A tab that sleeps: what its page showed, and that it loads as it wakes. */
    const asleepNow = (at: StripTab, asleep: SleepingTab): DesktopBrowserTab => {
      const now = pagelessNow(asleep.ref, at, asleep.url, asleep.title);
      const to = asleep.waking?.to ?? null;
      // Where someone takes it shows from then on, as for a tab that is awake.
      const pending = shown(
        to === null || to === "page"
          ? ""
          : "url" in to
            ? to.url
            : to.entry === asleep.pages?.index
              ? ""
              : (asleep.pages?.pages[to.entry]?.url ?? ""),
      ).slice(0, 8192);
      const loads = to !== null && (now.url !== "" || pending !== "");
      return {
        ...now,
        ...waysOf(headedPages(asleep)),
        asleep: true,
        loading: loads,
        waiting: loads,
        pending: pending === "" ? null : pending,
        zoom: zooms.of(asleep.url),
        internal: now.url === "" ? at.internal : null,
        muted: asleep.muted,
        icon: asleep.icon,
        botOn: asleep.automated,
        // What its site asks as it loads.
        asking: permissions.asking(asleep.ref),
        signIn: browser.signIn(asleep.ref),
        extensionTab: asleep.pageId,
      };
    };

    const tabNow = (ref: BrowserTabRef): DesktopBrowserTab | null => {
      const tab = browser.tab(ref);
      const at = strip.at(ref);
      if (at === undefined) return null;
      if (at.crashed !== null) return crashedNow(ref, at, at.crashed);
      const asleep = browser.asleep(ref);
      if (asleep !== undefined) return asleepNow(at, asleep);
      if (tab === undefined || tab.contents.isDestroyed()) return null;
      const { contents } = tab;
      const url = pageUrl(ref, contents).slice(0, 8192);
      // Where it is made to go shows from then on, though its page may take a moment to be left.
      const heading = tab.dialogs.heading();
      const pending = heading?.to ?? at.pending;
      return {
        ref,
        url,
        // A tab with no page yet has no title: Chromium's would be `about:blank`.
        title: url === "" ? "" : contents.getTitle().slice(0, 1024),
        loading: heading !== null || contents.isLoading(),
        waiting: heading !== null || (contents.isLoading() && contents.isWaitingForResponse()),
        canGoBack: contents.navigationHistory.canGoBack(),
        canGoForward: contents.navigationHistory.canGoForward(),
        zoom: Math.min(500, Math.max(25, Math.round(contents.getZoomFactor() * 100))),
        private: tab.private,
        held: held.has(ref),
        pending: pending === null || shown(pending) === "" ? null : pending.slice(0, 8192),
        failed:
          at.failed === null
            ? null
            : {
                url: at.failed.url.slice(0, 8192),
                code: at.failed.code,
                error: at.failed.error.slice(0, 256),
                proceed: certificates.proceedOf(tab, at.failed.url),
                unsecured: at.failed.unsecured,
              },
        unsafe: at.failed === null && certificates.unsafe(tab),
        crashed: false,
        asleep: false,
        internal: url === "" ? at.internal : null,
        pinned: at.pinned,
        group: at.group,
        audible: contents.isCurrentlyAudible(),
        muted: contents.isAudioMuted(),
        media: tabMedia(ref),
        reader: !reading.has(ref) ? "unavailable" : reading.get(ref) === true ? "on" : "available",
        devTools: devTools.dockOf(ref),
        icon: browser.icon(ref),
        asking: permissions.asking(ref),
        using: [...permissions.using(ref)],
        site: permissions.siteOf(tab),
        botOn: tab.automated(),
        loginOffer: browser.loginOffer(ref),
        signIn: browser.signIn(ref),
        dialog: tab.dialogs.shown(),
        formOffer: offerOf(browser.formOffer(ref), "address"),
        cardOffer: offerOf(browser.formOffer(ref), "card"),
        passkey: passkeyOf(ref),
        extensionTab: extensions.tabId(contents),
        webApp: tab.private ? null : webApps.of(ref, url),
        otherBrowser: otherBrowsers.of(tab),
        blockedPopups: popups.blocked(ref),
      };
    };

    /**
     * The kind of window the page `from` draws: the main window's, the shared ones'; `null` for a
     * browser window gone, whose page may ask nothing more.
     */
    const kindOfSender = (from: Sender): BrowserWindowKind | null =>
      from === "main" ? "shared" : (strip.kindOf(from) ?? null);

    /** `id`'s window as the pages draw it: its tabs that the state lists, and whether it is open. */
    const windowNow = (id: BrowserWindowId, listed: ReadonlySet<BrowserTabRef>) => {
      const pane = panes.get(id);
      const open = pane !== undefined && !pane.window.isDestroyed();
      const front = strip.front(id);
      return {
        id,
        kind: strip.kindOf(id) ?? "shared",
        name: strip.nameOf(id),
        tabs: strip.order(id).filter((ref) => listed.has(ref)),
        groups: strip.groups(id),
        front: front !== null && listed.has(front) ? front : null,
        selected: strip.selected(id).filter((ref) => listed.has(ref)),
        open,
        focused: open && pane.window.isFocused(),
        fills: open && (pane.window.isMaximized() || pane.window.isFullScreen()),
        fullScreen:
          !open || !pane.window.isFullScreen()
            ? "no"
            : pane.filling !== null && pane.filling === front
              ? "page"
              : "window",
        app: strip.appOf(id),
        popup: strip.isPopup(id),
        sidePanel: extensions.panel(id),
        panels: extensions.panelChoices(id),
      } satisfies DesktopBrowserWindow;
    };

    /**
     * A closed tab as the lists of what was closed show it: the page it was on. */
    const closedTabNow = (tab: ClosedTab): DesktopClosedTab => {
      const page = tab.history === null ? undefined : shownPage(tab.history);
      const url = shown(page?.url ?? tab.url).slice(0, 8192);
      return {
        url,
        title: url === "" ? "" : (page?.title ?? "").slice(0, 1024),
        icon: url === "" ? null : browser.siteIcon(url),
        internal: url === "" ? tab.internal : null,
      };
    };

    /** A tab of an earlier launch's window, as the lists of what was closed show it. */
    const earlierTabNow = (tab: SessionWindow["tabs"][number]): DesktopClosedTab =>
      closedTabNow({
        url: tab.url,
        internal: tab.internal,
        pinned: tab.pinned,
        history: tab.history,
      });

    /** What can be opened again in a window of `kind`, as its windows list it; a window put away, by its tabs now. */
    const closedNow = (
      kind: BrowserWindowKind,
      tabs: ReadonlyArray<DesktopBrowserTab>,
    ): ReadonlyArray<DesktopClosed> => {
      const byRef = new Map(tabs.map((tab) => [tab.ref, tab]));
      return strip.recentlyClosed(kind).flatMap((entry): ReadonlyArray<DesktopClosed> => {
        switch (entry.kind) {
          case "tab":
            return [{ _tag: "tab", id: entry.id, tab: closedTabNow(entry.tab) }];
          case "group":
            return [
              {
                _tag: "group",
                id: entry.id,
                title: entry.group.title,
                color: entry.group.color,
                tabs: entry.tabs.map(closedTabNow),
              },
            ];
          case "window": {
            const held = strip.order(entry.window).flatMap((ref) => {
              const tab = byRef.get(ref);
              return tab === undefined || tab.private
                ? []
                : [{ url: tab.url, title: tab.title, icon: tab.icon, internal: tab.internal }];
            });
            return held.length === 0 ? [] : [{ _tag: "window", id: entry.id, tabs: held }];
          }
          case "earlier": {
            // Its tabs a bot has opened again since are open, not in it.
            const left = entry.kept.tabs.filter((tab) => strip.at(tab.ref) === undefined);
            return left.length === 0
              ? []
              : [{ _tag: "window", id: entry.id, tabs: left.map(earlierTabNow) }];
          }
        }
      });
    };

    /** The browser now, as the page of `here`'s window reads it, or another of the app's pages
     * (`null`). Each kind of window sees its own (decision 0169): a private window's page the
     * private windows and their downloads, any other page the shared ones, so the main
     * window's page, which tells the server who is on each tab, never hears of a private one.
     */
    const stateNow = (): ((here: BrowserWindowId | null) => DesktopBrowserState) => {
      const tabs = strip.all().flatMap((ref) => tabNow(ref) ?? []);
      const listed = new Set(tabs.map((tab) => tab.ref));
      const windows = strip.windows().map((id) => windowNow(id, listed));
      const rest = {
        downloadSettings: downloads.settings(),
        history: history.revision(),
        sites: [...permissions.sites()],
        addressBar,
        devTools: devToolsKept.size,
        homeButton: home.button,
        caret,
        apps: [...webApps.list()],
      };
      const ofKind = (kind: BrowserWindowKind) => {
        const theirs = windows.filter((window) => window.kind === kind);
        const held = new Set(theirs.flatMap((window) => window.tabs));
        return {
          tabs: tabs.filter((tab) => held.has(tab.ref)),
          windows: theirs,
          closed: closedNow(kind, tabs),
          downloads: downloads.bubble(kind),
          downloadsUnseen: downloads.unseen(kind),
          downloadList: downloads.revision(kind),
        };
      };
      const seen: Record<BrowserWindowKind, ReturnType<typeof ofKind>> = {
        shared: ofKind("shared"),
        private: ofKind("private"),
      };
      return (here) => ({
        ...rest,
        ...seen[here === null ? "shared" : (strip.kindOf(here) ?? "shared")],
        here,
      });
    };

    /** The group each of the shared windows' tabs is in, as the server lists it. */
    const groupedNow = (state: DesktopBrowserState) => {
      const groups = new Map(
        state.windows.flatMap((window) => window.groups.map((group) => [group.id, group])),
      );
      return state.tabs.map((tab) => {
        const group = tab.group === null ? undefined : groups.get(tab.group);
        return {
          ref: tab.ref,
          group:
            group === undefined ? null : { id: group.id, title: group.title, color: group.color },
        };
      });
    };

    let extensionsScheduled = false;
    /**
     * Tells the windows the extensions now, once for everything that changes
     * together: on a channel of their own, so a tab that changes does not
     * send them again.
     */
    const extensionsChanged = () => {
      if (extensionsScheduled) return;
      extensionsScheduled = true;
      queueMicrotask(() => {
        extensionsScheduled = false;
        const state = encodeExtensions(extensions.state());
        for (const { window } of pagesNow()) {
          if (!window.isDestroyed())
            window.webContents.send(IPC_CHANNELS.browserExtensionsChanged, state);
        }
      });
    };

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

    /** Draws `ref` in `pane`, its window, where the window's page asked, or hides it. */
    const drawIn = (pane: Pane, ref: BrowserTabRef) => {
      const at = strip.at(ref);
      const tab = browser.tab(ref);
      if (at === undefined || tab === undefined) return;
      const { bounds } = pane.placement;
      // A page in full screen fills its window, over the window's own page.
      const filling = pane.filling === ref && pane.window.isFullScreen();
      // Something of the window over it, or a bot typing a login into it: a still, and no input.
      const covered = pane.placement.covered || held.has(ref);
      // The page's CSS pixels, in the window's own: the page may be zoomed.
      const scale = pane.window.webContents.getZoomFactor();
      const scaled = (box: { x: number; y: number; width: number; height: number }) => ({
        x: Math.round(box.x * scale),
        y: Math.round(box.y * scale),
        width: Math.max(0, Math.round(box.width * scale)),
        height: Math.max(0, Math.round(box.height * scale)),
      });
      // Its docked developer tools, where the page laid them out beside it; none over a page
      // that fills the window.
      const toolsAt = pane.placement.devTools === null || filling ? null : pane.placement.devTools;
      const shows =
        strip.front(pane.id) === ref &&
        onScreen(pane.window) &&
        bounds !== null &&
        at.failed === null &&
        pageUrl(ref, tab.contents) !== "";
      if (shows && covered) {
        if (pane.still === ref) return;
        pane.still = ref;
        const covering = ++pane.coverings;
        const { window } = pane;
        // A view that has not drawn its page, as a new tab's whose page came while something
        // lay over it, has no picture of it: the window draws nothing of the page until it is
        // uncovered.
        if (unseen.has(ref)) {
          devTools.place(ref, null);
          return;
        }
        // The picture first, then the view goes: the page never shows a hole.
        // Either way, only while it is still to be covered: what covered it may be gone by then.
        const stillCovered = () =>
          panes.get(pane.id) === pane &&
          !window.isDestroyed() &&
          pane.still === ref &&
          pane.coverings === covering;
        const cover = () => {
          if (!stillCovered()) return;
          browser.cover(ref);
          devTools.place(ref, null);
        };
        // A page that arrived but has not painted yet gives its picture only once it paints,
        // which a slow page takes seconds to (verified on Linux, Electron 44): while it loads,
        // its view, with nothing drawn, waits no longer than that over the window, and the
        // picture follows.
        if (tab.contents.isLoading()) {
          runFork(Effect.andThen(Effect.sleep(STILL_WAIT_MS), Effect.sync(cover)));
        }
        void Promise.all([
          tab.contents.capturePage(),
          toolsAt === null ? Promise.resolve(null) : devTools.capture(ref),
        ]).then(([image, tools]) => {
          keepPreview(ref, image);
          if (!stillCovered()) return;
          // A view that has not painted yet gives an empty picture: the page keeps what it has.
          if (!image.isEmpty()) {
            window.webContents.send(
              IPC_CHANNELS.browserStill,
              encodeStill({
                tab: ref,
                image: stillOf(image),
                ...(tools === null ? {} : { devTools: stillOf(tools) }),
              }),
            );
          }
          cover();
        }, cover);
        return;
      }
      if (pane.still === ref) pane.still = null;
      if (!shows || bounds === null) {
        browser.hide(ref);
        devTools.place(ref, null);
        return;
      }
      const { width, height } = pane.window.getContentBounds();
      unseen.delete(ref);
      retitled.delete(ref);
      browser.show(ref, pane.window, filling ? { x: 0, y: 0, width, height } : scaled(bounds));
      devTools.place(
        ref,
        toolsAt === null ? null : { window: pane.window, bounds: scaled(toolsAt) },
      );
      // A tab's view that came into the window lies over the bubbles: they go back on top.
      pane.bubbles.raise();
      // Someone typing in the page as a bot's fill began has the keys there again.
      if (refocus.delete(ref) && pane.window.isFocused()) tab.contents.focus();
    };

    /** Draws each open window's tab in front where its page asked, and hides every other tab. */
    const draw = () => {
      for (const pane of panes.values()) {
        // A still is of the tab in front: one that is no longer, or gone elsewhere, has none.
        if (pane.still !== null && strip.front(pane.id) !== pane.still) pane.still = null;
      }
      for (const ref of strip.all()) {
        const pane = paneOf(ref);
        if (pane === undefined) {
          browser.hide(ref);
          devTools.place(ref, null);
        } else drawIn(pane, ref);
      }
      // Each window's side panel, beside its tab in front: covered with it.
      for (const pane of panes.values())
        extensions.drawPanel(
          pane.id,
          pane.window,
          pane.panel === null
            ? null
            : { ...pane.panel, covered: pane.panel.covered || pane.placement.covered },
        );
      // The link's address stays over the page and its panel.
      statusBubble.redraw();
    };

    /** The tab the person now has in front of them, which the server and the extensions hear of. */
    const focusOn = (ref: BrowserTabRef | null) => {
      runFork(browser.focus(ref));
    };

    /**
     * The tab the person looks at: the one in front of the open window they
     * used last, while that window shows it.
     */
    const lookedAt = () => {
      const pane = lastPane();
      return pane === undefined || pane.placement.bounds === null ? null : strip.front(pane.id);
    };

    /** The tab the person looked at when the windows last heard: an extension's popup is of that tab. */
    let toldFront: BrowserTabRef | null = null;
    /** Opens the page of `ref` again: one that cannot open leaves its tab as a crashed one. */
    const wake = (ref: BrowserTabRef) =>
      runFork(
        browser
          .wake(ref)
          .pipe(Effect.catch((error) => Effect.logWarning("A tab did not open again", error))),
      );
    /** The tabs in front whose page the person stopped on its way back: each stays without until it is used. */
    const cutShort = new Set<BrowserTabRef>();
    let scheduled = false;
    /** Tells the windows the browser's state now, and draws it. */
    const tell = () => {
      scheduled = false;
      const looked = lookedAt();
      if (toldFront !== looked) {
        toldFront = looked;
        extensions.closePopup();
        autofill.hide();
      }
      // The tab in front of an open window has its page; the others wait asleep until they are used.
      const fronts = new Set([...panes.values()].map((pane) => strip.front(pane.id)));
      for (const ref of cutShort) if (!fronts.has(ref)) cutShort.delete(ref);
      for (const front of fronts) {
        const asleep = front === null ? undefined : browser.asleep(front);
        if (asleep !== undefined && asleep.waking === null && !cutShort.has(asleep.ref))
          wake(asleep.ref);
      }
      const stateFor = stateNow();
      for (const { window, here } of pagesNow()) {
        if (!window.isDestroyed())
          window.webContents.send(IPC_CHANNELS.browserChanged, encodeState(stateFor(here)));
      }
      runFork(browser.grouped(groupedNow(stateFor(null))));
      draw();
      tabsKept.changed();
      closeEmpty();
      extensions.browserChanged();
    };
    /** Tells the windows the browser changed, once for everything that changes together. */
    const changed = () => {
      if (scheduled) return;
      scheduled = true;
      queueMicrotask(() => {
        if (scheduled) tell();
      });
    };

    /** The engines the address bar searches with, as the app's settings keep them. */
    const searchOf = (now: Settings): AddressBarSettings => ({
      engine: now.browserSearchEngine,
      custom: now.browserSearchEngines,
      suggest: now.browserSearchSuggest,
      fullUrls: now.browserFullUrls,
    });
    let addressBar = addressBarOf(searchOf(yield* settings.get));
    yield* settings.changes.pipe(
      Stream.map((now) => addressBarOf(searchOf(now))),
      Stream.runForEach((now) =>
        Effect.sync(() => {
          addressBar = now;
          changed();
        }),
      ),
      Effect.forkScoped,
    );
    /** Keeps the engines `change` leaves; the windows hear of them once they are kept. */
    const changeSearch = (change: (now: AddressBarSettings) => AddressBarSettings) =>
      runFork(
        settings
          .update((now) => {
            const next = change(searchOf(now));
            return {
              ...now,
              browserSearchEngine: next.engine,
              browserSearchEngines: next.custom,
              browserSearchSuggest: next.suggest,
              browserFullUrls: next.fullUrls,
            };
          })
          .pipe(
            Effect.asVoid,
            Effect.catch((error) =>
              Effect.logWarning("Keeping the address bar's engines failed", error),
            ),
          ),
      );
    // The window's page shows the Home button as the person's setting changes.
    yield* settings.changes.pipe(
      Stream.map((now) => now.browserHome),
      Stream.changesWith((a, b) => a.button === b.button && a.page === b.page),
      Stream.runForEach((now) =>
        Effect.sync(() => {
          home = now;
          changed();
        }),
      ),
      Effect.forkScoped,
    );
    yield* settings.changes.pipe(
      Stream.map((now) => now.browserCaret),
      Stream.changesWith((a, b) => a.on === b.on && a.ask === b.ask),
      Stream.runForEach((now) =>
        Effect.sync(() => {
          caret = now;
          for (const tab of browser.tabs()) {
            if (!tab.contents.isDestroyed()) tab.contents.setCaretBrowsingEnabled(now.on);
          }
          changed();
        }),
      ),
      Effect.forkScoped,
    );
    // On Wayland a hidden tab may wait in the main window (`onScreen`), which it leaves as that hides.
    if (onWayland()) shelveWhileAway(options.main);

    /**
     * A window closes once its last tab has closed or gone to another window,
     * as a browser's window does. Its page has already heard of it, with the
     * window still open.
     */
    const closeEmpty = () => {
      for (const pane of panes.values()) {
        // The window a drag's pointer is held in waits for it to go up (`hold`).
        if (pane.revealed && pane !== dragging?.source && strip.order(pane.id).length === 0)
          pane.window.close();
      }
    };

    // -----------------------------------------------------------------------
    // The browser's own windows

    /**
     * Where `id`'s window opens: where it was as it was put away; for an
     * app's, where its window last closed; for a new one, a step from the
     * window in front of the person, so both show, or where a browser's
     * window last closed.
     */
    const openingPlace = (id: BrowserWindowId): WindowState | null => {
      const kept = places.get(id);
      if (kept !== undefined) return kept;
      const appId = strip.appOf(id);
      const appPlace = appId === null ? null : (webApps.get(appId)?.place ?? null);
      if (appPlace !== null) return appPlace;
      const beside = lastPane();
      if (beside === undefined || beside.window.isDestroyed())
        return appId === null ? windowPlace : null;
      const { x, y, width, height } = beside.window.getNormalBounds();
      return { x: x + CASCADE, y: y + CASCADE, width, height, maximized: false };
    };

    /** Where a pop-up asked to be, its page's size the one it asked for, a step from `opener`'s window where it did not say. */
    const popupPlaceOn = (asked: PopupPlace, opener: BrowserWindowId | undefined): WindowState => {
      const { size } = POPUP_WINDOW_SIZE;
      const beside =
        (opener === undefined ? undefined : panes.get(opener)?.window)?.getNormalBounds() ??
        screen.getPrimaryDisplay().workArea;
      return {
        x: asked.x ?? beside.x + CASCADE,
        y: asked.y ?? beside.y + CASCADE,
        width: asked.width ?? size.width,
        height: (asked.height ?? size.height) + CONTROLS_ROW.webApp,
        maximized: false,
      };
    };

    /** Where `id`'s window is on the screen, or was as it was put away; `null` if it never showed. */
    const placeOf = (id: BrowserWindowId): WindowState | null => {
      const pane = panes.get(id);
      if (pane === undefined || pane.window.isDestroyed() || !pane.revealed)
        return places.get(id) ?? null;
      return { ...pane.window.getNormalBounds(), maximized: pane.maximized };
    };

    /**
     * Marks the window of the installed app `app` as the app (decision 0175):
     * its icon, and on Windows its own place on the taskbar, which its
     * shortcut shares, and which pinned opens the app again. macOS shows
     * J3 Bots' own icon.
     */
    const markAppWindow = (window: BrowserWindow, appId: BrowserAppId) => {
      const icon = webApps.windowIcon(appId);
      if (icon === null) {
        markBrowserWindow(window, browserIcon);
        return;
      }
      if (process.platform === "linux") window.setIcon(icon);
      if (process.platform !== "win32") return;
      window.setIcon(icon);
      window.setAppDetails({
        appId: webApps.modelId(appId),
        appIconPath: icon,
        appIconIndex: 0,
        relaunchCommand: windowsCommandLine(webApps.launch(appId)),
        relaunchDisplayName: webApps.get(appId)?.name ?? BROWSER_NAME,
      });
    };

    /** The room for a page in `ref`'s window, or in the one a tab not in one yet would open in. */
    const pageRoom = (ref: BrowserTabRef): { width: number; height: number } | null => {
      const id = strip.windowOf(ref) ?? lastPane()?.id;
      if (id === undefined) return null;
      const pane = panes.get(id);
      const bounds = pane?.placement.bounds ?? null;
      if (pane !== undefined && !pane.window.isDestroyed() && bounds !== null) {
        const scale = pane.window.webContents.getZoomFactor();
        const width = Math.round(bounds.width * scale);
        const height = Math.round(bounds.height * scale);
        return width > 0 && height > 0 ? { width, height } : null;
      }
      // With nothing laid out in it yet, as wide as it opens: a page wraps by its width.
      const place = placeOf(id);
      if (place === null) return null;
      const { width, height } = place.maximized ? screen.getDisplayMatching(place).workArea : place;
      return { width, height };
    };

    /** Opens `id`'s window, or answers it where it is open or on its way. */
    const openWindow = (id: BrowserWindowId): Pane => {
      const open = panes.get(id);
      if (open !== undefined) return open;
      const appId = strip.appOf(id);
      // An app's window, and a pop-up: one tab under a title bar, which closes with it.
      const single = strip.holdsOne(id);
      const sizes = strip.isPopup(id) ? POPUP_WINDOW_SIZE : BROWSER_WINDOW_SIZE;
      // Where it was, whole on a display there now.
      const placed = openingBounds(
        openingPlace(id),
        screen.getAllDisplays().map((display) => display.workArea),
        sizes,
      );
      // A private window is always dark, in the stock look, whatever the person's (decision 0169).
      const kind = strip.kindOf(id) ?? "shared";
      // Its tab strip is its top row, which its controls share; one for a single tab, its title bar.
      const window = windowWithControls(
        single
          ? CONTROLS_ROW.webApp
          : browserStripRow({ windows: WINDOWS, fills: placed.maximized }),
        {
          ...placed.bounds,
          minWidth: sizes.min.width,
          minHeight: sizes.min.height,
          show: false,
          title: appId === null ? BROWSER_NAME : (webApps.get(appId)?.name ?? BROWSER_NAME),
          backgroundColor:
            kind === "private" ? hexColor(colors.background.dark) : options.fill.windowBackground(),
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
        },
      );
      // Shown once its page lays out its tab in front (`laidOut`); a page that cannot, as it is,
      // and one that has not in a while all the same, so the window is never kept from sight.
      // Before `keepsPage`, which asks only in a window in sight.
      window.webContents.once("did-fail-load", () => reveal(opened));
      window.webContents.once("render-process-gone", () => reveal(opened));
      const opened: Pane = {
        id,
        window,
        page: keepsPage(window, {
          i18n,
          leave: { label: ({ t }) => t("desktop.broke.close"), go: () => window.close() },
        }),
        placement: NOWHERE,
        still: null,
        coverings: 0,
        filling: null,
        revealed: false,
        maximizes: placed.maximized,
        maximized: placed.maximized,
        bubbles: makeWindowBubbles(window),
        panel: null,
        returnsTo: null,
      };
      // Its page opens its bubbles as windows of its own, which lie over its tabs; anything else
      // it opens goes out to the system, as the app's other pages' links do.
      window.webContents.setWindowOpenHandler((details) => {
        const bubble = opened.bubbles.opened(details);
        if (bubble !== null) return bubble;
        const external = externalUrl(details.url);
        if (external !== null) void shell.openExternal(external);
        return { action: "deny" };
      });
      panes.set(id, opened);
      strip.windowBack(id);
      if (kind === "shared") followFill(window, options.fill);
      if (appId === null) markBrowserWindow(window, browserIcon);
      else markAppWindow(window, appId);
      runFork(Effect.sleep(REVEAL_WAIT).pipe(Effect.andThen(Effect.sync(() => reveal(opened)))));
      shelveWhileAway(window);
      // A page that loads again starts with nothing laid out.
      window.webContents.on("did-start-navigation", (details) => {
        if (panes.get(id) !== opened || !details.isMainFrame || details.isSameDocument) return;
        opened.placement = NOWHERE;
        // The page that loads opens its own.
        opened.bubbles.close();
        opened.panel = null;
        draw();
      });
      window.on("focus", () => {
        strip.used(id);
        focusOn(lookedAt());
        const { returnsTo } = opened;
        opened.returnsTo = null;
        if (returnsTo !== null && strip.front(id) === returnsTo) focusPage(returnsTo);
        changed();
      });
      window.on("blur", changed);
      // A mouse's back and forward buttons, and a keyboard's, take the tab in front back or
      // forward, wherever in the window the pointer is, as in Chrome. Windows and Linux tell
      // the window (read in Electron 44.10.1's `NativeWindowViews`: on Linux a handler on the
      // window hears the press over its tab's view too); a Mac's page tells its tab
      // (pageGestures.preload.ts).
      window.on("app-command", (_event, name) => {
        const asked =
          name === "browser-backward"
            ? "back"
            : name === "browser-forward"
              ? "forward"
              : name === "browser-home"
                ? "home"
                : null;
        const front = strip.front(id);
        if (asked !== null && front !== null) command({ _tag: asked, tab: front }, id);
      });
      // The extensions' keys, pressed while the window's own page has them: its address, its
      // menus, a page of the app's in its tab.
      window.webContents.on("before-input-event", (event, input) => {
        if (input.type !== "keyDown") return;
        const front = strip.front(id);
        const contents = front === null ? undefined : browser.tab(front)?.contents;
        if (extensionKeys(pressedOf(input), contents, window)) event.preventDefault();
      });
      // A Mac's swipe between pages with three fingers, where its trackpad is set so: one to
      // the left goes back, as Chrome's (read in Chromium's `bridged_content_view.mm` and
      // `GetGestureCommand`); Electron names it by AppKit's own sign of the swipe.
      window.on("swipe", (_event, direction) => {
        const way = direction === "left" ? "back" : direction === "right" ? "forward" : null;
        const front = strip.front(id);
        if (way !== null && front !== null) command({ _tag: way, tab: front }, id);
      });
      // Maximized, as it is kept: in full screen too, which leaves it maximized beneath.
      window.on("maximize", () => {
        opened.maximized = true;
        changed();
      });
      window.on("unmaximize", () => {
        if (!window.isFullScreen()) opened.maximized = false;
        changed();
      });
      let placeSaved = false;
      window.on("close", (event) => {
        // Its tabs close with it, or every tab when the app does: a page that holds work not saved
        // is asked for first, and the window stays if the person stays on one. A quit under way is
        // not held.
        const closesApp = panes.size === 1 && options.closesWithBrowser();
        if (!appQuitting && (closesApp || single || kind === "private")) {
          const closing = () => (closesApp ? everyTab() : strip.order(id));
          if (askedFirst(closing()).length > 0) {
            event.preventDefault();
            runFork(
              Effect.map(leaveAll(closing), (leave) => {
                if (!leave) return opened.page.bringBack();
                // The page asked about may have opened a window that was put away: the app closes
                // with the last of them.
                for (const pane of closesApp ? [...panes.values()] : [opened])
                  if (!pane.window.isDestroyed()) pane.window.close();
              }),
            );
            return;
          }
        }
        if (single) {
          // An app's window closes as the app does, its tab with it, as Chrome's; where it was is
          // kept with the app, which writes it as the app quits. A pop-up closes with its tab too.
          if (appId !== null && opened.revealed)
            webApps.placed(appId, { ...window.getNormalBounds(), maximized: opened.maximized });
          const tabs = [...strip.order(id)];
          browser.evacuate(window);
          if (panes.get(id) === opened) panes.delete(id);
          places.delete(id);
          for (const ref of tabs) runFork(browser.close(ref));
          strip.dropEmpty(id);
          focusOn(lookedAt());
          changed();
          return;
        }
        // The last private window, with a private download still coming in, asks first; a quit
        // under way is not held.
        if (
          kind === "private" &&
          !appQuitting &&
          cancelsPrivateDownloads(new Set(strip.order(id)))
        ) {
          event.preventDefault();
          closingPrivate(strip.order(id), id, () => {
            if (!window.isDestroyed()) window.close();
          });
          return;
        }
        // Where it was, for the next time it opens, in this launch or the next, saved before it
        // goes, so a quit does not end the app first; one that never showed keeps the place it had.
        if (opened.revealed && !placeSaved) {
          event.preventDefault();
          const kept: WindowState = { ...window.getNormalBounds(), maximized: opened.maximized };
          places.set(id, kept);
          windowPlace = kept;
          runFork(
            settings
              .update((now) => ({ ...now, browserWindow: kept }))
              .pipe(
                Effect.catch((error) =>
                  Effect.logWarning("Saving the browser window's place failed", error),
                ),
                Effect.ensuring(
                  Effect.sync(() => {
                    placeSaved = true;
                    // Holding the close back stopped a quit under way: it goes on.
                    if (appQuitting) app.quit();
                    else if (!window.isDestroyed()) window.close();
                  }),
                ),
              ),
          );
          return;
        }
        // A shared window's tabs stay open, hidden, for the bots on them; their views go to the
        // shelf first. A private window's close with it, as in Chrome: no bot is on them.
        // One whose page asks whether it may close stays, as nothing shows the question any more.
        for (const ref of strip.order(id)) {
          const dialogs = browser.tab(ref)?.dialogs;
          if (dialogs?.askedToClose() === true) dialogs.stays();
        }
        browser.evacuate(window);
        devTools.windowClosing(window);
        extensions.drawPanel(id, undefined, null);
        if (kind === "private") {
          for (const ref of strip.order(id)) runFork(browser.close(ref));
        }
        if (panes.get(id) === opened) panes.delete(id);
        // Put away by the person, it can be opened again as a closed window is in Chrome.
        if (!appQuitting) strip.windowAway(id);
        // Its page held the pointer of a drag: no more of it comes.
        if (dragging?.source === opened) {
          dragging = null;
          strip.hold(null);
        }
        // A window whose first tab never came is gone with it.
        strip.dropEmpty(id);
        focusOn(lookedAt());
        changed();
      });
      window.on("closed", () => {
        if (panes.size > 0) return;
        for (const listener of windowClosed) listener();
      });
      window
        .loadURL(`${options.appOrigin}/browser`)
        .catch((error: unknown) =>
          runFork(Effect.logError("Loading the browser's window failed", error)),
        );
      return opened;
    };

    /** A page in full screen no longer fills its window: it closed, or went to another. */
    const stopFilling = (ref: BrowserTabRef) => {
      for (const pane of panes.values()) {
        if (pane.filling !== ref) continue;
        pane.filling = null;
        if (!pane.window.isDestroyed() && pane.window.isFullScreen())
          pane.window.setFullScreen(false);
      }
    };

    /** Puts a browser's window on the person's screen, in front, as it was when it last closed. */
    const reveal = (shown: Pane) => {
      if (shown.revealed || shown.window.isDestroyed()) return;
      shown.revealed = true;
      // A window a dragged tab opened shows without taking the focus from the one holding the pointer.
      const inactive = quietly.delete(shown.id);
      // Every tab closed, or was dragged on, while it was on its way: there is nothing to show it for.
      if (strip.order(shown.id).length === 0) {
        shown.window.close();
        return;
      }
      if (shown.maximizes) shown.window.maximize();
      if (inactive) shown.window.showInactive();
      else shown.window.show();
      strip.used(shown.id);
      focusOn(strip.front(shown.id));
    };

    /** A browser's window has laid out its page: it shows once that page lays out its tab in front. */
    const laidOut = (shown: Pane) => {
      if (shown.revealed || shown.placement.bounds === null) return;
      if (shown.placement.tab === strip.front(shown.id)) reveal(shown);
    };

    /**
     * Puts `ref` in front of its window, which opens for it, or comes forward
     * where it is open: from the main window, as from a bot's tab, the person
     * is taken to the tab.
     */
    const show = (ref: BrowserTabRef) => {
      const id = strip.windowOf(ref);
      if (id === undefined) return;
      // The tab that leaves the front is kept as it looked, for its preview.
      const leaving = strip.front(id);
      if (leaving !== null && leaving !== ref) capturePreview(leaving);
      strip.put(ref);
      strip.used(id);
      const shown = openWindow(id);
      // The person looks at this tab next: what it asks is drawn by the window's page.
      shown.page.bringBack();
      // A window on its way shows by itself, once its page lays out this tab.
      if (shown.revealed) bringForward(shown.window);
      focusOn(ref);
    };

    /** Selects `ref` as a click in its window's strip does, its window being where the person is. */
    const select = (ref: BrowserTabRef, how: TabSelection) => {
      const id = strip.windowOf(ref);
      if (id === undefined) return;
      const leaving = strip.front(id);
      strip.select(ref, how);
      const front = strip.front(id);
      if (leaving !== null && leaving !== front) capturePreview(leaving);
      if (front !== null) focusOn(front);
    };

    // -----------------------------------------------------------------------
    // Tabs dragged out of a strip (decision 0142)

    let dragging: TabDragging | null = null;
    /** The windows a dragged tab is opening: they show without taking the focus. */
    const quietly = new Set<BrowserWindowId>();

    /** `pane`'s page as the screen has it. */
    const areaOf = (pane: Pane): TabDrag.PageArea<Pane> => ({
      id: pane,
      content: pane.window.getContentBounds(),
      zoom: pane.window.webContents.getZoomFactor(),
      strip: browserStripRow({
        windows: WINDOWS,
        fills: pane.window.isMaximized() || pane.window.isFullScreen(),
      }),
    });
    /** How far `window`'s content is from its outer edge, which `setPosition` places. */
    const frameOf = (window: BrowserWindow): TabDrag.Point => {
      const outer = window.getBounds();
      const content = window.getContentBounds();
      return { x: content.x - outer.x, y: content.y - outer.y };
    };
    /** Tells `pane`'s page where the dragged tabs are over its strip, or that they left it. */
    const tellOver = (pane: Pane, over: BrowserTabDragOver) => {
      if (!pane.window.isDestroyed()) {
        pane.window.webContents.send(IPC_CHANNELS.browserTabDragOver, over);
      }
    };
    /** What `drag` moves now: its group's tabs as they are, or its tabs. */
    const draggedTabs = (drag: TabDragging) =>
      drag.group === null ? drag.tabs : strip.tabsOf(drag.group);
    /** The strip under the pointer is `over`'s, or none: its page draws the tabs where the pointer is. */
    const hover = (drag: TabDragging, over: TabDragging["over"], drop = false) => {
      if (drag.over !== null && drag.over.pane !== over?.pane) tellOver(drag.over.pane, null);
      drag.over = over;
      if (over === null) return;
      const tabs = draggedTabs(drag);
      tellOver(over.pane, {
        tab: drag.tab,
        tabs: tabs.length > 0 ? tabs : [drag.tab],
        group: drag.group,
        x: over.x,
        grab: drag.grab,
        drop,
      });
    };

    /** Moves what `drag` holds to `window`, at `index` or last, or to a new window (`null`). */
    const carry = (drag: TabDragging, window: BrowserWindowId | null, index: number | null) => {
      if (drag.group === null) return strip.moveTabs(drag.tabs, window, index, drag.tab);
      const shown = strip.moveGroup(drag.group, window, index);
      return shown === null ? null : (strip.windowOf(shown) ?? null);
    };

    /**
     * The tabs come into `pane`'s strip, under the pointer at `x` in its page,
     * as Chrome attaches a dragged tab to the strip it is over: the window
     * that followed the pointer with them is left with none.
     */
    const attach = (drag: TabDragging, pane: Pane, x: number) => {
      if (strip.windowOf(drag.tab) !== pane.id) {
        const leaving = strip.front(pane.id);
        if (carry(drag, pane.id, null) === null) return;
        if (leaving !== null && leaving !== strip.front(pane.id)) capturePreview(leaving);
        const left = drag.moving;
        drag.moving = null;
        // A window of their own closes as it is left with no tab. The one the pointer is held in
        // stays until it goes up, as Chrome keeps it where it cannot hand the pointer to another
        // window: back where it was.
        if (left === drag.source && !left.window.isDestroyed()) {
          left.window.setBounds(drag.startedAt);
        }
        // The window they come into is the one in front, as in Chrome.
        if (!pane.window.isDestroyed()) pane.window.moveTop();
        strip.used(pane.id);
        focusOn(lookedAt());
      }
      hover(drag, { pane, x });
    };

    /**
     * Over no strip, the tabs follow the pointer at `point` on the screen in a
     * window: the one they were dragged out of when they were all its tabs, as
     * in Chrome, or else a new one, as large, which opens under the pointer
     * without taking the focus from the window that holds it.
     */
    const detach = (drag: TabDragging, point: TabDrag.Point) => {
      hover(drag, null);
      if (drag.moving === null) {
        const home = drag.alone ? drag.source : null;
        if (home !== null) {
          if (strip.windowOf(drag.tab) !== home.id && carry(drag, home.id, 0) === null) return;
          drag.moving = home;
        } else {
          const zoom = drag.source.window.webContents.getZoomFactor();
          const corner = TabDrag.windowAt(point, drag.anchor, zoom);
          const frame = frameOf(drag.source.window);
          const { width, height } = drag.source.window.getNormalBounds();
          const torn = carry(drag, null, null);
          if (torn === null) return;
          places.set(torn, {
            x: corner.x - frame.x,
            y: corner.y - frame.y,
            width,
            height,
            maximized: false,
          });
          quietly.add(torn);
          show(drag.tab);
          drag.moving = panes.get(torn) ?? null;
          return;
        }
      }
      const { moving } = drag;
      if (moving === null || moving.window.isDestroyed()) return;
      const corner = TabDrag.windowAt(
        point,
        drag.anchor,
        moving.window.webContents.getZoomFactor(),
      );
      const frame = frameOf(moving.window);
      moving.window.setPosition(corner.x - frame.x, corner.y - frame.y);
    };

    /** The pointer is at `at` in the dragging page: the tabs go into the strip under it, or follow it. */
    const dragAlong = (drag: TabDragging, at: TabDrag.Point) => {
      const source = areaOf(drag.source);
      if (!drag.placeable) {
        // Where no window's place is known, only the strip of the window holding the pointer is found.
        const width = source.content.width / source.zoom;
        const over = TabDrag.overStrip(at, width, source.strip);
        hover(drag, over ? { pane: drag.source, x: at.x } : null);
        return;
      }
      const point = TabDrag.onScreen(source, at);
      // The windows on the screen of the tabs' kind but the one that follows the pointer, the one
      // used last first: a window of another kind never takes them, nor one that has no strip.
      const kind = strip.kindOf(drag.source.id);
      const areas = strip.byUse().flatMap((id) => {
        const pane = panes.get(id);
        return pane === undefined ||
          pane === drag.moving ||
          // Every tab of it dragged, the window the pointer is held in goes along, or waits.
          (drag.alone && pane === drag.source) ||
          !pane.revealed ||
          !onScreen(pane.window) ||
          strip.kindOf(id) !== kind ||
          strip.holdsOne(id)
          ? []
          : [areaOf(pane)];
      });
      const under = TabDrag.stripUnder(point, areas);
      if (under === undefined) detach(drag, point);
      else attach(drag, under.id, TabDrag.inPage(under, point).x);
    };

    /** Puts what `drag` moved back where it was, in the window it was dragged out of. */
    const putBack = (drag: TabDragging) => {
      const { source } = drag;
      if (drag.group !== null) {
        strip.moveGroup(drag.group, source.id, drag.from[0]?.index ?? null);
      } else {
        // In the order they stood, so each goes back to its place among the others.
        for (const { ref, index, group } of drag.from) {
          strip.moveTo(ref, source.id, index);
          if (group !== null) strip.move(ref, index, group);
        }
        for (const { ref } of drag.from) if (ref !== drag.tab) strip.select(ref, "toggle");
        strip.select(drag.tab, "keep");
      }
      if (drag.alone && drag.moving === source && !source.window.isDestroyed()) {
        source.window.setBounds(drag.startedAt);
      }
      show(drag.tab);
    };

    const dragTab = (
      asked: Extract<DesktopBrowserCommand, { readonly _tag: "dragTab" }>,
      from: BrowserWindowId,
    ) => {
      const source = panes.get(from);
      if (source === undefined || source.window.isDestroyed()) return;
      const { tab, group, phase, at, anchor, grab } = asked;
      if (phase === "out") {
        if (dragging !== null || strip.windowOf(tab) !== from) return;
        const order = strip.order(from);
        const selected = strip.selected(from);
        const tabs =
          group !== null
            ? strip.tabsOf(group)
            : selected.length > 1 && selected.includes(tab)
              ? selected
              : [tab];
        if (!tabs.includes(tab) || tabs.some((ref) => strip.windowOf(ref) !== from)) return;
        const alone = tabs.length === order.length;
        const drag: TabDragging = {
          tab,
          tabs,
          group,
          source,
          from: tabs.map((ref) => ({
            ref,
            index: order.indexOf(ref),
            group: strip.at(ref)?.group ?? null,
          })),
          alone,
          placeable: !onWayland() && !source.window.isFullScreen(),
          anchor,
          grab,
          startedAt: source.window.getBounds(),
          moving: null,
          over: null,
        };
        dragging = drag;
        if (drag.placeable) {
          // The window holding the pointer stays, though every tab leaves it, until it goes up.
          strip.hold(from);
          // Every tab of it takes the window along, at the size it has when not maximized.
          if (alone && source.window.isMaximized()) source.window.unmaximize();
        }
        dragAlong(drag, at);
        return;
      }
      const drag = dragging;
      if (drag === null || drag.tab !== tab || drag.source !== source) return;
      if (phase === "move") {
        dragAlong(drag, at);
        return;
      }
      dragging = null;
      if (phase === "drop") {
        if (drag.over !== null) {
          // Let go over a strip, with the tabs in it: its page puts them where it draws them.
          hover(drag, drag.over, true);
        } else {
          // Let go elsewhere: the tabs keep the window that followed the pointer, or get one now.
          if (drag.moving === null && strip.windowOf(drag.tab) === source.id && !drag.alone) {
            carry(drag, null, null);
          }
          show(drag.tab);
        }
      } else {
        // Called off: everything goes back where it was.
        hover(drag, null);
        if (drag.placeable || strip.windowOf(drag.tab) !== source.id) putBack(drag);
      }
      // The window the pointer was held in, left with no tab, closes now.
      strip.hold(null);
      changed();
    };

    // -----------------------------------------------------------------------
    // Each tab, as the browser tells of it

    const follow = (event: LocalBrowserEvent) =>
      Effect.sync(() => {
        switch (event.type) {
          case "opened": {
            const { tab, opener } = event;
            // It closed before this was heard, which comes next.
            if (tab.contents.isDestroyed()) return;
            if (event.popup === null) strip.opened(tab.ref, kindOfTab(tab), opener);
            else {
              const from = opener === null ? undefined : strip.windowOf(opener);
              const id = strip.openedAsPopup(tab.ref, kindOfTab(tab));
              places.set(id, popupPlaceOn(event.popup, from));
            }
            // A tab that crashed or slept has a page once more, under its ref.
            strip.crashed(tab.ref, null);
            cutShort.delete(tab.ref);
            // A bot's tab for a task goes with its other tabs of that task.
            if (event.group !== null) strip.joinNamed(tab.ref, event.group);
            if (!tab.private) extensions.tabOpened(tab.contents);
            watch(tab, event.visits);
            spellIn(tab.contents.session);
            // A page the person opened from their tab comes in front of them.
            if (event.popup !== null) show(tab.ref);
            else if (opener !== null && !event.background) {
              strip.put(tab.ref);
              focusOn(tab.ref);
            }
            changed();
            return;
          }
          case "changed": {
            const { passkey } = event.page;
            if (passkey === undefined || passkey === null) passkeys.delete(event.tab.ref);
            else passkeys.set(event.tab.ref, passkey);
            changed();
            return;
          }
          case "offered":
            changed();
            return;
          case "asked": {
            // The window draws it over the page, which had the keys.
            const pane = paneOf(event.tab);
            if (
              browser.tab(event.tab)?.dialogs.shown() != null &&
              pane !== undefined &&
              drawn(event.tab) &&
              pane.window.isFocused()
            )
              pane.window.webContents.focus();
            changed();
            return;
          }
          case "slept": {
            const { tab } = event;
            if (event.cutShort) cutShort.add(tab);
            // Its picture stays, for its preview.
            const picture = previews.get(tab);
            forgetPage(tab);
            permissions.slept(tab);
            if (picture !== undefined) previews.set(tab, picture);
            strip.find(tab, "");
            changed();
            return;
          }
          case "automated": {
            // A bot drives the page itself: the article over it gives way.
            const tab = browser.tab(event.tab);
            if (event.automated && tab !== undefined) runFork(leaveReader(event.tab, tab.contents));
            changed();
            return;
          }
          case "filled":
            // As Chromium's autofill leaves the person in the filled field, not on the key.
            focusPage(event.tab);
            return;
          case "formField": {
            // Listed only under a field of the page the person sees and can type in.
            if (event.asked === null || !drawn(event.tab) || held.has(event.tab)) {
              autofill.hide(event.tab);
              return;
            }
            const { kind, box } = event.asked;
            const ask = autofill.asked(event.tab, box, kind);
            if (ask !== null) tellAutofill({ _tag: "asked", ask, tab: event.tab, kind });
            return;
          }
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
            // A page whose process went stays as a crashed tab, which the person reloads or closes.
            if (event.crashed && strip.at(event.tab) !== undefined) {
              forgetPage(event.tab);
              permissions.closed(event.tab);
              strip.crashed(event.tab, { title: event.title, history: event.history });
              changed();
              return;
            }
            tabGone(event.tab, event.history);
            return;
          }
        }
      });

    /** What the app keeps of `ref`'s page, which is gone. */
    const forgetPage = (ref: BrowserTabRef) => {
      certificates.closed(ref);
      popups.closed(ref);
      previews.delete(ref);
      passkeys.delete(ref);
      unseen.delete(ref);
      retitled.delete(ref);
      runFork(FiberMap.remove(settling, ref));
      forgetMedia(ref);
      mediaReaders.delete(ref);
      runFork(FiberMap.remove(readerChecks, ref));
      reading.delete(ref);
      readerTurns.delete(ref);
      webApps.forget(ref);
      stopFilling(ref);
      autofill.hide(ref);
      held.delete(ref);
      refocus.delete(ref);
    };

    /** `ref` closed, with its pages as it closed (`history`): it leaves its window. */
    const tabGone = (ref: BrowserTabRef, history: TabHistory | null) => {
      forgetPage(ref);
      keptAwake.delete(ref);
      permissions.closed(ref);
      const left = strip.closed(ref, history);
      // The person now looks at the tab that took its place, if the window shows it.
      if (left?.wasFront === true) focusOn(lookedAt());
      changed();
    };

    /**
     * Listens to what a tab's page does that the windows show. `visits`: the page it is on is one
     * someone has just taken it to.
     */
    const watch = (tab: DesktopTab, visits: boolean) => {
      const { ref, contents, private: isPrivate } = tab;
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
      // A site's first page after a launch takes the zoom the person kept for it; Chromium
      // holds it for the site's next pages while the app runs. A private tab keeps none:
      // Chromium holds what the person gave it while the private windows' partition lives.
      const zoomAsKept = (url: string) => {
        if (isPrivate) return;
        const kept = zooms.of(url);
        if (Math.round(contents.getZoomFactor() * 100) !== kept) contents.setZoomFactor(kept / 100);
      };
      /** Keeps the page the tab came to in the history: a reload counts for no visit. */
      const visited = (url: string, reload: boolean) => {
        if (isPrivate || !/^https?:/.test(url)) return;
        const by = visitorOn(ref);
        runFork(
          Effect.map(Clock.currentTimeMillis, (at) =>
            history.visited({ url, title: contents.getTitle(), at, by }, reload),
          ),
        );
      };
      // A tab whose first page came before it was told of, as one opened on the pages it had.
      const first = shownUrl(contents);
      if (first !== "") {
        strip.navigated(ref, first);
        standing = standingNow(first);
        zoomAsKept(first);
        if (visits && tab.failed() === null) visited(first, false);
      }
      strip.failed(ref, tab.failed());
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
        checkReadable(ref, contents);
        // Whether its page can be installed as an app; never a private tab's.
        if (!isPrivate) webApps.check(ref, contents);
        // Whatever was on its way arrived, failed or turned into a download.
        strip.pending(ref, null);
        changed();
      });
      contents.on("audio-state-changed", changed);
      // Chromium says when a player starts or stops, not which: the page says what plays now.
      const readMedia = () =>
        runFork(
          FiberMap.run(
            mediaReads,
            ref,
            Effect.map(mediaOf(contents), (now) => {
              if (Option.isNone(now)) return;
              media.set(ref, now.value);
              wantArtwork(ref, contents, now.value.artwork);
              changed();
            }),
          ).pipe(Effect.asVoid),
        );
      mediaReaders.set(ref, readMedia);
      contents.on("media-started-playing", readMedia);
      contents.on("media-paused", readMedia);
      contents.on("page-title-updated", (_event, title) => {
        const url = shownUrl(contents);
        // The title a page settles on names it in the history.
        if (!isPrivate && url !== "") history.retitled(url, title);
        if (!contents.isLoading() && !drawn(ref)) retitled.add(ref);
        changed();
      });
      contents.on("did-navigate-in-page", (_event, url, isMainFrame) => {
        if (isMainFrame) {
          standing = standingNow(url);
          // A page that changes in place may now read as an article, or no longer.
          checkReadable(ref, contents);
        }
        changed();
      });
      contents.on("did-start-navigation", (details) => {
        if (asksToLeave(details.url)) return;
        if (details.isMainFrame && !details.isSameDocument) {
          // The address shows at once when the person or a bot asked for it, as the browser
          // started it; a page's own navigation shows only once it arrives, so the page cannot
          // name another site.
          const asked =
            (browser.tab(ref)?.takeNavigationAsked() ?? null) !== null &&
            (details.initiator === null || details.initiator === undefined);
          strip.failed(ref, tab.failed());
          strip.pending(ref, asked ? details.url : null);
        }
        changed();
      });
      contents.on("did-redirect-navigation", (details) => {
        const pending = strip.at(ref)?.pending ?? null;
        if (pending !== null && details.isMainFrame && !details.isSameDocument) {
          strip.pending(ref, details.url);
        }
      });
      contents.on("did-navigate", (_event, url) => {
        strip.pending(ref, null);
        // The page that played is gone, and its media with it.
        forgetMedia(ref);
        // A new page: the article of the last is gone with it, and this one is yet to be read.
        runFork(FiberMap.remove(readerChecks, ref));
        reading.delete(ref);
        webApps.forget(ref);
        if (url !== "about:blank") strip.navigated(ref, url);
        zoomAsKept(url);
        const before = standing;
        standing = standingNow(url);
        if (browser.tab(ref)?.view.getVisible() === false) unseen.add(ref);
        else unseen.delete(ref);
        const reload =
          before !== null &&
          before.url === url &&
          before.index === standing.index &&
          before.length === standing.length;
        // As Chromium's history: back and forward are visits, a reload one that counts for none.
        visited(url, reload);
        changed();
      });
      contents.on("did-fail-load", (_event, _code, _error, url, isMainFrame) => {
        if (!isMainFrame || asksToLeave(url)) return;
        // Its error page commits with no `did-navigate`: the page that commits next is no reload.
        standing = null;
        // Another navigation that cut this one short is still on its way.
        if (strip.at(ref)?.pending === url) strip.pending(ref, null);
        strip.failed(ref, tab.failed());
      });
      // Ctrl and the wheel, or a pinch, zoom as the zoom's keys do: where the tab shows, its window
      // zooms it and shows the zoom's bubble, as Chrome does.
      contents.on("zoom-changed", (_event, direction) => {
        const to = direction === "in" ? "in" : "out";
        const pane = paneOf(ref);
        if (pane !== undefined && !pane.window.isDestroyed() && strip.front(pane.id) === ref) {
          pane.window.webContents.send(
            IPC_CHANNELS.browserShortcut,
            encodeShortcut({ shortcut: to === "in" ? "zoomIn" : "zoomOut", tab: ref }),
          );
          return;
        }
        zoomPage(contents, to);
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
      contents.on("blur", () => autofill.tabBlurred(ref));
      contents.setCaretBrowsingEnabled(caret.on);
      contents.on("update-target-url", (_event, url) => statusBubble.target(ref, url));
      contents.on("before-mouse-event", (_event, mouse) => {
        if (mouse.type === "mouseMove") statusBubble.pointer(ref, mouse.x, mouse.y);
      });
      // The browser's shortcuts, pressed while the page has the keys, go to its
      // window's page. The page hears one first, unless Chrome keeps it for
      // itself, and the browser acts on it once the page leaves it (pageKeys.ts).
      contents.on("before-input-event", (event, input) => {
        // The list of saved addresses under the field takes the arrows, Enter and Escape.
        if (autofill.key(ref, input)) {
          event.preventDefault();
          return;
        }
        if (input.type !== "keyDown") return;
        const pressed = pressedOf(input);
        if (extensionKeys(pressed, contents, paneOf(ref)?.window)) {
          event.preventDefault();
          return;
        }
        const shortcut = browserShortcutOf(pressed, {
          mac,
          loading: contents.isLoading() || browser.tab(ref)?.dialogs.heading() != null,
        });
        // A key the page leaves goes on to the window: to the app's menu, and
        // on Windows to the system's keys, which a tab keeps (quit, copy on a
        // Mac, Alt+F4). Not one of the browser's, which the menu has too
        // (reload, zoom, full screen, close), nor one that comes back from the
        // page while a shortcut still waits for its word. Read in Electron
        // 44.10.1's `PlatformHandleKeyboardEvent`, which asks once the page
        // left the key.
        contents.setIgnoreMenuShortcuts(shortcut !== null || pageKeys.waiting(contents));
        const pane = paneOf(ref);
        if (shortcut === null || pane === undefined || pane.window.isDestroyed()) return;
        const act = () => pressFor(ref, shortcut);
        const reserved = shortcutIsReserved(shortcut, {
          mac,
          fullscreen: pane.window.isFullScreen(),
          // Under a page that fills the window, as a video in full screen does.
          toolbarShowing: pane.filling !== ref,
        });
        // One the page will not hear, which a hold on the tab dropped, is the browser's now.
        // One the page takes as its own is the person using the page (tab.ts).
        const answers = { act, taken: () => browser.tab(ref)?.personKeyTaken() };
        if (!reserved && !event.defaultPrevented && pageKeys.offer(contents, pressed, answers)) {
          return;
        }
        event.preventDefault();
        act();
      });
      // As in the window's own page: its window has no menu bar for Alt to show.
      opensMenuFromKeys(contents, () => {
        const pane = paneOf(ref);
        return pane === undefined || pane.window.isDestroyed() ? null : pane.window;
      });
    };

    yield* browser.local.pipe(
      Stream.runForEach((event) =>
        // The tabs told of after one that went wrong are heard all the same.
        Effect.catchDefect(follow(event), (cause) =>
          Effect.logWarning("The app did not follow a tab", cause),
        ),
      ),
      Effect.forkScoped,
    );

    /** Keeps the zoom the person gave a shared tab's site; a private tab's is forgotten with it. */
    const zoomed = (ref: BrowserTabRef, contents: WebContents) => {
      if (browser.tab(ref)?.private === false) {
        zooms.zoomed(contents.getURL(), Math.round(contents.getZoomFactor() * 100));
      }
    };

    /**
     * Asks the page of `ref` whether it reads as an article, once it settles:
     * a site's page, and not while it shows the article.
     */
    const checkReadable = (ref: BrowserTabRef, contents: WebContents) => {
      if (reading.get(ref) === true) return;
      if (!/^https?:/.test(contents.getURL())) {
        if (reading.delete(ref)) changed();
        return;
      }
      runFork(
        FiberMap.run(
          readerChecks,
          ref,
          Effect.map(pageReader.readable(contents), (readable) => {
            if (Option.isNone(readable) || reading.get(ref) === true) return;
            if (readable.value) reading.set(ref, false);
            else reading.delete(ref);
            changed();
          }),
        ).pipe(Effect.asVoid),
      );
    };

    /** Takes the article away from over `ref`'s page, where it shows: a bot is to have the page. */
    const leaveReader = (ref: BrowserTabRef, contents: WebContents): Effect.Effect<void> =>
      readerTurn(ref)(Effect.suspend(() => leaveShown(ref, contents)));

    /** Takes the article away, in the tab's turn: taken as away only once it is gone. */
    const leaveShown = (ref: BrowserTabRef, contents: WebContents): Effect.Effect<void> =>
      reading.get(ref) !== true
        ? Effect.void
        : Effect.andThen(
            pageReader.hide(contents),
            Effect.sync(() => {
              if (reading.has(ref)) reading.set(ref, false);
              changed();
            }),
          );

    /** Shows the article of `ref`'s page over it, or the page again: never while a bot drives it. */
    const readIn = (ref: BrowserTabRef, on: boolean) =>
      runFork(
        readerTurn(ref)(
          Effect.suspend(() => {
            const tab = browser.tab(ref);
            if (tab === undefined || !reading.has(ref) || reading.get(ref) === on)
              return Effect.void;
            if (!on) return leaveShown(ref, tab.contents);
            if (tab.automated()) return Effect.void;
            return Effect.map(pageReader.show(tab.contents, readerLook.get()), (shown) => {
              // A page whose article Readability cannot find after all offers none.
              if (shown) reading.set(ref, true);
              else reading.delete(ref);
              changed();
            });
          }),
        ),
      );

    const pageFailed = (cause: unknown) =>
      new BrowserHostError({ reason: "page", detail: String(cause).slice(0, 500) });

    /**
     * Asks where to save a file of `ref`'s page, named after its title in the
     * downloads folder, and has `write` write it there. The person asked for
     * the file, and is told in a dialog when it is not there.
     */
    const saveOfPage = <E>(
      ref: BrowserTabRef,
      file: {
        /** What is saved, for the log. */
        readonly what: string;
        readonly extension: string;
        readonly filters: Array<FileFilter>;
        readonly failed: string;
        readonly write: (contents: WebContents, to: string) => Effect.Effect<void, E>;
      },
    ) => {
      const tab = browser.tab(ref);
      const window = paneOf(ref)?.window;
      if (tab === undefined || window === undefined || window.isDestroyed()) return;
      const title = tab.contents.getTitle().trim();
      const named = savedName(title === "" ? i18n().t("desktopBrowser.newTab") : title);
      // A PDF's title is often its file's name, extension and all.
      const name = named.toLowerCase().endsWith(`.${file.extension}`)
        ? named
        : `${named}.${file.extension}`;
      runFork(
        Effect.gen(function* () {
          const chosen = yield* Effect.tryPromise({
            try: () =>
              dialog.showSaveDialog(window, {
                defaultPath: path.join(app.getPath("downloads"), name),
                filters: file.filters,
              }),
            catch: pageFailed,
          });
          if (chosen.canceled || chosen.filePath === undefined || tab.contents.isDestroyed())
            return;
          yield* file.write(tab.contents, chosen.filePath);
        }).pipe(
          Effect.catch((error) =>
            Effect.andThen(
              Effect.logWarning(`Saving ${file.what} failed`, error),
              Effect.sync(() => {
                if (window.isDestroyed()) return;
                void dialog.showMessageBox(window, { type: "error", message: file.failed });
              }),
            ),
          ),
        ),
      );
    };

    /**
     * Takes a picture of `ref`'s page, what it shows or all of it, for the
     * screenshot's editor. Looking at the page, not using it: a bot on the
     * tab goes on. One that fails says so in a dialog, and the editor closes.
     */
    const takeScreenshot = (
      ref: BrowserTabRef,
      area: ScreenshotArea,
    ): Effect.Effect<ScreenshotTaken> => {
      const tab = browser.tab(ref);
      if (tab === undefined) return Effect.succeed({ _tag: "failed" });
      return screenshotOf(tab.contents, area).pipe(
        Effect.map((png): ScreenshotTaken => ({ _tag: "taken", png: new Uint8Array(png) })),
        Effect.catch((error) =>
          Effect.as(
            Effect.andThen(
              Effect.logWarning("Taking a screenshot of a page failed", error),
              Effect.sync(() => {
                const window = paneOf(ref)?.window;
                if (window === undefined || window.isDestroyed()) return;
                void dialog.showMessageBox(window, {
                  type: "error",
                  message: i18n().t("desktopBrowser.screenshot.failed"),
                });
              }),
            ),
            { _tag: "failed" as const },
          ),
        ),
      );
    };

    /**
     * Copies the picture the screenshot's editor made of `ref`'s page, or asks
     * where to save it and saves it there. The window hears that it is done,
     * and says so; one that fails says so in a dialog.
     */
    const keepScreenshot = (ref: BrowserTabRef, png: Uint8Array, to: ScreenshotTo) => {
      const tab = browser.tab(ref);
      const window = paneOf(ref)?.window;
      if (tab === undefined || window === undefined || window.isDestroyed()) return;
      const title = tab.contents.getTitle().trim();
      const name = `${savedName(title === "" ? i18n().t("desktopBrowser.newTab") : title)}.png`;
      const taken = () => {
        if (!window.isDestroyed()) {
          window.webContents.send(
            IPC_CHANNELS.browserScreenshot,
            encodeScreenshot({ tab: ref, to }),
          );
        }
      };
      runFork(
        Effect.gen(function* () {
          // Read as a picture and written again: what is kept is a PNG the app made.
          const image = nativeImage.createFromBuffer(Buffer.from(png));
          if (image.isEmpty()) return yield* pageFailed("The editor's picture is no PNG.");
          const made = image.toPNG();
          if (to === "clipboard") {
            const blob = new Blob([new Uint8Array(made)], { type: "image/png" });
            yield* Effect.tryPromise({
              try: () => clipboard.write([new ClipboardItem({ "image/png": blob })]),
              catch: pageFailed,
            });
            return taken();
          }
          const chosen = yield* Effect.tryPromise({
            try: () =>
              dialog.showSaveDialog(window, {
                defaultPath: path.join(app.getPath("downloads"), name),
                filters: [{ name: "PNG", extensions: ["png"] }],
              }),
            catch: pageFailed,
          });
          if (chosen.canceled || chosen.filePath === undefined) return;
          yield* fs.writeFile(chosen.filePath, made);
          taken();
        }).pipe(
          // The person asked for the picture, and is told it is not there.
          Effect.catch((error) =>
            Effect.andThen(
              Effect.logWarning("Keeping a screenshot of a page failed", error),
              Effect.sync(() => {
                if (window.isDestroyed()) return;
                void dialog.showMessageBox(window, {
                  type: "error",
                  message: i18n().t("desktopBrowser.screenshot.failed"),
                });
              }),
            ),
          ),
        ),
      );
    };

    /**
     * The QR code of `text` as a PNG, black on white with its quiet zone,
     * copied, or saved where the person picks, over `from`'s window, named
     * for `site` as Chrome names it (`qrcode_<site>.png`).
     */
    const qrCode: Parameters<typeof makeCommand>[0]["qrCode"] = ({ text, site, to }, from) => {
      const window = panes.get(from)?.window;
      if (window === undefined || window.isDestroyed()) return;
      runFork(
        Effect.gen(function* () {
          const png = yield* Effect.try({ try: () => qrPng(text), catch: pageFailed });
          if (to === "clipboard") {
            const image = new Blob([new Uint8Array(png)], { type: "image/png" });
            return yield* Effect.tryPromise({
              try: () => clipboard.write([new ClipboardItem({ "image/png": image })]),
              catch: pageFailed,
            });
          }
          const name = savedName(site === "" ? "qrcode" : `qrcode_${site}`);
          const chosen = yield* Effect.tryPromise({
            try: () =>
              dialog.showSaveDialog(window, {
                defaultPath: path.join(app.getPath("downloads"), `${name}.png`),
                filters: [{ name: "PNG", extensions: ["png"] }],
              }),
            catch: pageFailed,
          });
          if (chosen.canceled || chosen.filePath === undefined) return;
          yield* fs.writeFile(chosen.filePath, png);
        }).pipe(Effect.catch((error) => Effect.logWarning("Keeping a QR code failed", error))),
      );
    };

    /**
     * The system's share menu for `ref`'s page, at `at` in its window's page:
     * a Mac's, which Electron reaches; elsewhere none is offered.
     */
    const share = (ref: BrowserTabRef, at: { readonly x: number; readonly y: number }) => {
      const tab = browser.tab(ref);
      const pane = paneOf(ref);
      if (process.platform !== "darwin" || tab === undefined || pane === undefined) return;
      const url = shownUrl(tab.contents);
      if (url === "" || pane.window.isDestroyed()) return;
      const zoom = pane.window.webContents.getZoomFactor();
      new ShareMenu({ urls: [url] }).popup({
        window: pane.window,
        x: Math.round(at.x * zoom),
        y: Math.round(at.y * zoom),
      });
    };

    /** The browser's processes now, each named by the pages in it, for the task manager. */
    const tasksNow = () => {
      const tabs = new Set(browser.tabs().map((tab) => tab.contents));
      // By the host of their pages' addresses, which is the extension's id.
      const extensionNames = new Map(
        extensions
          .state()
          .extensions.map((extension): readonly [string, string] => [extension.id, extension.name]),
      );
      const windows = new Set(
        [options.main, ...[...panes.values()].map((pane) => pane.window)].flatMap((window) =>
          window.isDestroyed() ? [] : [window.webContents],
        ),
      );
      const pages = allContents.getAllWebContents().flatMap((contents): Array<PageProcess> => {
        if (contents.isDestroyed() || contents.isCrashed()) return [];
        const pid = contents.getOSProcessId();
        if (tabs.has(contents)) {
          const name =
            contents.getTitle() || shownUrl(contents) || i18n().t("desktopBrowser.newTab");
          return [{ pid, kind: "tab", name }];
        }
        if (windows.has(contents)) return [{ pid, kind: "app", name: "" }];
        const url = URL.parse(contents.getURL());
        if (url?.protocol === "chrome-extension:") {
          return [{ pid, kind: "extension", name: extensionNames.get(url.host) ?? url.host }];
        }
        return [];
      });
      return tasksOf(app.getAppMetrics(), pages);
    };

    /**
     * Ends the process `pid` when it runs the browser's tabs alone, as Chrome's
     * End process does: its tabs close, as a page that crashed does.
     */
    const endProcess = (pid: number) => {
      const task = tasksNow().find((each) => each.pid === pid);
      if (task === undefined || !task.endable) return;
      endPages(
        browser
          .tabs()
          .map((tab) => tab.contents)
          .filter((contents) => !contents.isDestroyed() && contents.getOSProcessId() === pid),
      );
    };

    /** Asks where to save `ref`'s page as a PDF, and saves it there. */
    const savePdf = (ref: BrowserTabRef) =>
      saveOfPage(ref, {
        what: "a page as a PDF",
        extension: "pdf",
        filters: [{ name: "PDF", extensions: ["pdf"] }],
        failed: i18n().t("desktopBrowser.inPage.savePdfFailed"),
        write: (contents, to) =>
          Effect.tryPromise({
            try: () => contents.printToPDF({ printBackground: true }),
            catch: pageFailed,
          }).pipe(Effect.flatMap((pdf) => fs.writeFile(to, pdf))),
      });

    /** The print preview of each browser window: Escape in its pages closes it, as in the page. */
    const printPreview = makePrintPreview({
      escape: (window) => {
        if (window.isDestroyed()) return;
        window.webContents.focus();
        window.webContents.send(IPC_CHANNELS.browserPrintEscape);
      },
    });

    /**
     * Prints `ref`'s page as the print preview set it: to a PDF saved where
     * the person picks, or to its printer, without the system's dialog. One
     * that fails says so in a dialog; one the person called off at the
     * printer's own prompt does not.
     */
    const printTo = (ref: BrowserTabRef, settings: PrintSettings) => {
      if (settings.destination._tag === "pdf") {
        return saveOfPage(ref, {
          what: "a page as a PDF",
          extension: "pdf",
          filters: [{ name: "PDF", extensions: ["pdf"] }],
          failed: i18n().t("desktopBrowser.inPage.savePdfFailed"),
          write: (contents, to) =>
            printedOf(contents, settings).pipe(
              Effect.flatMap((printed) =>
                printed._tag === "pdf"
                  ? fs.writeFile(to, printed.pdf).pipe(Effect.mapError(pageFailed))
                  : Effect.fail(pageFailed("No page to save.")),
              ),
            ),
        });
      }
      const tab = browser.tab(ref);
      const window = paneOf(ref)?.window;
      if (tab === undefined || window === undefined || window.isDestroyed()) return;
      const notPrinted = () => {
        if (window.isDestroyed()) return;
        void dialog.showMessageBox(window, {
          type: "error",
          message: i18n().t("desktopBrowser.print.failed"),
        });
      };
      runFork(
        printPreview
          .print(tab.contents, settings, (sent, reason) => {
            if (sent || reason === "cancelled") return;
            runFork(Effect.logWarning("Printing a page failed", reason));
            notPrinted();
          })
          .pipe(
            Effect.catch((error) =>
              Effect.andThen(
                Effect.logWarning("Printing a page failed", error),
                Effect.sync(notPrinted),
              ),
            ),
          ),
      );
    };

    /**
     * Asks where to save `ref`'s HTML page, and saves it there: with its files
     * in a folder beside it, or as one MHTML file. The save dialog does not say
     * which of its types the person picked, so the name's extension tells.
     */
    const savePageWhole = (ref: BrowserTabRef) =>
      saveOfPage(ref, {
        what: "a page",
        extension: "html",
        filters: [
          { name: i18n().t("desktopBrowser.savePage.complete"), extensions: ["html", "htm"] },
          { name: i18n().t("desktopBrowser.savePage.singleFile"), extensions: ["mhtml", "mht"] },
        ],
        failed: i18n().t("desktopBrowser.savePage.failed"),
        write: (contents, to) =>
          Effect.tryPromise({
            try: () =>
              contents.savePage(
                to,
                /^\.mht(?:ml)?$/i.test(path.extname(to)) ? "MHTML" : "HTMLComplete",
              ),
            catch: pageFailed,
          }),
      });

    /** Asks where to save the file `ref` shows, as a PDF or a picture, and saves it there as it is. */
    const saveFile = (ref: BrowserTabRef, extension: string) =>
      saveOfPage(ref, {
        what: "a page's file",
        extension,
        filters: [{ name: extension.toUpperCase(), extensions: [extension] }],
        failed: i18n().t("desktopBrowser.savePage.failed"),
        write: (contents, to) =>
          Effect.tryPromise({
            try: async () => {
              // Fetched again in the tab's own session, with its cookies, as Chrome saves it.
              const response = await contents.session.fetch(contents.getURL());
              if (!response.ok) throw new Error(`HTTP ${response.status}`);
              return new Uint8Array(await response.arrayBuffer());
            },
            catch: pageFailed,
          }).pipe(Effect.flatMap((bytes) => fs.writeFile(to, bytes))),
      });

    /**
     * Saves `ref`'s page as Chrome's Save page as does: an HTML page with its
     * files, and anything else, as a PDF or a picture, as the file it is. Its
     * type is read where the page's own scripts cannot change what it says.
     */
    const savePage = (ref: BrowserTabRef) => {
      const tab = browser.tab(ref);
      if (tab === undefined) return;
      runFork(
        Effect.tryPromise({
          try: () =>
            tab.contents.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD.save, [
              { code: "document.contentType" },
            ]),
          catch: pageFailed,
        }).pipe(
          Effect.map((type) =>
            savedAs(
              Option.getOrElse(decodeType(type), () => ""),
              tab.contents.getURL(),
            ),
          ),
          // A page that does not answer is saved as a page, as before.
          Effect.orElseSucceed(() => savedAs("", "")),
          Effect.map((how) =>
            how._tag === "page" ? savePageWhole(ref) : saveFile(ref, how.extension),
          ),
        ),
      );
    };

    /** `id`'s window fills the screen, or stops filling it. */
    const fullscreen = (id: BrowserWindowId) => {
      const window = panes.get(id)?.window;
      if (window !== undefined && !window.isDestroyed())
        window.setFullScreen(!window.isFullScreen());
    };

    // -----------------------------------------------------------------------
    // The page's menu

    /**
     * Opens `url` in a new tab of `kind`: beside `opener`, in its window, behind the person's; or
     * in front, in `into`.
     */
    const openFromPage = (
      url: string,
      kind: BrowserWindowKind,
      where:
        | { readonly _tag: "behind"; readonly opener: BrowserTabRef }
        | { readonly _tag: "front"; readonly into: BrowserWindowId },
      load: LoadURLOptions = {},
    ) =>
      runFork(
        Effect.gen(function* () {
          const tab = yield* browser.openForPerson({ private: kind === "private" });
          if (where._tag !== "front") {
            const { opener } = where;
            strip.openedByPerson(tab.ref, kind, opener, strip.windowOf(opener) ?? personWindow());
          } else strip.openedByPerson(tab.ref, kind, null, where.into);
          yield* browser.personUsed(tab.ref);
          tab.go(url, () => void tab.contents.loadURL(url, load).catch(() => undefined));
          if (where._tag !== "behind") show(tab.ref);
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

    /**
     * Hands what the person asked about to quick access, which opens over the page on the bot's
     * conversation with it, or, while that has nothing to show, to the main window's page.
     */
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
      void runPromise(
        about._tag === "image" ? fetchImage(contents, about.url) : Effect.succeed(null),
      ).then((file) => {
        const asked = checkAsk({
          bot: bot.id,
          tab: ref,
          page,
          about: within(about, file),
        });
        const { main } = options;
        if (Option.isNone(asked) || main.isDestroyed()) return;
        const pane = paneOf(ref);
        if (pane !== undefined) pane.returnsTo = ref;
        if (options.takeAsk(asked.value, windowOf(ref))) {
          // Its page follows the roster, so it says which bot the next menu offers.
          main.webContents.send(IPC_CHANNELS.browserAsked, bot.id);
          return;
        }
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
      const kind = kindOfTab(tab);
      switch (action._tag) {
        case "open":
          return openFromPage(action.url, kind, { _tag: "behind", opener: ref });
        case "openWindow":
          return openFromPage(action.url, kind, { _tag: "front", into: strip.newWindow(kind) });
        case "openPrivate":
          return openFromPage(action.url, "private", {
            _tag: "front",
            into: strip.lastUsed("private") ?? strip.newWindow("private"),
          });
        case "copyHighlight":
          return runFork(
            highlightLinkOf(contents).pipe(
              Effect.flatMap((link) =>
                Effect.tryPromise({
                  // With no highlight that names the selection alone, the page's own address.
                  try: () => clipboard.writeText(link ?? contents.getURL()),
                  catch: pageFailed,
                }),
              ),
              Effect.catch((error) =>
                Effect.logWarning("Copying a link to highlight failed", error),
              ),
            ),
          );
        case "searchImage":
          return runFork(
            Effect.gen(function* () {
              const image = yield* fetchImage(contents, action.url);
              if (image === null || contents.isDestroyed()) return;
              const boundary = Buffer.from(SecureRandom.randomBytesUnsafe(18)).toString("hex");
              const search = lensSearch(image, `----j3${boundary}`);
              openFromPage(search.url, kind, { _tag: "behind", opener: ref }, search.options);
            }),
          );
        case "media":
          return runFork(toggleMediaAt(contents, params.x, params.y, action.toggle));
        case "emoji":
          return app.showEmojiPanel();
        case "writingDirection":
          return runFork(writeDirection(contents, action.direction));
        case "spellLanguage":
        case "spellCheck": {
          const now = spelling ?? [i18n().locale];
          const chosen =
            action._tag === "spellCheck"
              ? action.on
                ? null
                : []
              : LANGUAGES.filter((each) =>
                  each === action.language ? action.on : now.includes(each),
                );
          return runFork(
            settings
              .update((kept) => ({ ...kept, browserSpelling: chosen }))
              .pipe(
                Effect.asVoid,
                Effect.catch((error) =>
                  Effect.logWarning("Keeping the browser's spelling failed", error),
                ),
              ),
          );
        }
        case "spellSettings":
          return openSettings("languages");
        case "search":
          return openFromPage(searchFor(defaultEngine(addressBar).url, action.text), kind, {
            _tag: "behind",
            opener: ref,
          });
        case "saveAs":
          // The person's, which asks where to save it.
          runFork(browser.personUsed(ref));
          downloads.saveAs(action.url, ref);
          return contents.downloadURL(action.url);
        case "copyImage":
          return contents.copyImageAt(params.x, params.y);
        case "edit":
        case "replaceMisspelling":
        case "learnWord":
        case "copyText":
          return performEdit(contents, action);
        case "pictureInPicture":
          return runFork(pictureInPictureAt(contents, params.x, params.y));
        case "back":
        case "forward":
        case "reload":
        case "savePage":
        case "viewSource":
        case "savePdf":
          return command({ _tag: action._tag, tab: ref }, strip.windowOf(ref) ?? "main");
        case "print": {
          // The tab's window opens its print preview, as Ctrl+P there does.
          const window = paneOf(ref)?.window;
          if (window === undefined || window.isDestroyed()) return;
          window.webContents.focus();
          window.webContents.send(
            IPC_CHANNELS.browserShortcut,
            encodeShortcut({ shortcut: "print", tab: ref }),
          );
          return;
        }
        case "inspect":
          // Opens the developer tools where they last were, on the element under the pointer.
          devTools.open(ref, contents, devToolsKept.dock);
          return contents.inspectElement(params.x, params.y);
        case "ask":
          return ask(ref, action.bot, action.about);
        case "translate": {
          const way = translateWay(extensions.state().extensions);
          switch (way._tag) {
            case "press": {
              // As the person's press of its button: its popup, or its click. With no button
              // to press, nothing comes over the page, which takes its keys back.
              const pressable = extensions
                .state()
                .extensions.some((each) => each.id === way.extension && each.button);
              if (pressable && pressAsked(way.extension, "person", paneOf(ref)?.window)) return;
              if (!contents.isDestroyed()) contents.focus();
              return;
            }
            case "extensions":
              return command(
                { _tag: "openPage", page: "extensions" },
                strip.windowOf(ref) ?? "main",
              );
            case "store":
              return command({ _tag: "open", input: way.url }, strip.windowOf(ref) ?? "main");
          }
        }
      }
    };

    // -----------------------------------------------------------------------
    // The menus over a tab: a page's and a tab's own. The browser window's page
    // draws them, in the app's look, over the tab's still, and says which row
    // the person picked. One is open at a time: a newer one takes its place.

    /** A row of a drawn menu, with what picking it does. */
    type MenuEntry = DrawnMenuEntry;

    let menus = 0;
    let drawnMenu: {
      readonly id: string;
      readonly entries: ReadonlyArray<MenuEntry>;
      /** After the answer, the row's work done: `picked`, the row the person chose, if any. */
      readonly done: (picked: MenuEntry | null) => void;
    } | null = null;

    /** Has `ref`'s window draw `entries` as a menu over it, opening `at`, in its page's CSS pixels. */
    const drawMenu = (
      ref: BrowserTabRef,
      at: { readonly x: number; readonly y: number },
      entries: ReadonlyArray<MenuEntry>,
      done: (picked: MenuEntry | null) => void,
    ) => {
      const pane = paneOf(ref);
      if (pane === undefined || pane.window.isDestroyed() || entries.length === 0) return;
      const before = drawnMenu;
      menus += 1;
      const id = `menu-${menus}`;
      drawnMenu = { id, entries, done };
      // The one it takes the place of ends unanswered.
      before?.done(null);
      const menu = checkMenu({
        id,
        tab: ref,
        at: { x: Math.round(at.x), y: Math.round(at.y) },
        fills: pane.filling === ref && pane.window.isFullScreen(),
        rows: rowsOf(entries),
      });
      if (Option.isNone(menu)) {
        drawnMenu = null;
        return;
      }
      // The keys go to the menu: the page under it had them.
      pane.window.webContents.focus();
      pane.window.webContents.send(IPC_CHANNELS.browserContextMenu, encodeMenu(menu.value));
    };

    /** Has the window of `group`, a group the person just made, open its editor. */
    const editGroup = (group: TabGroupId) => {
      const first = strip.tabsOf(group)[0];
      const pane = first === undefined ? undefined : paneOf(first);
      if (pane === undefined || pane.window.isDestroyed()) return;
      // The keys go to the editor's name.
      pane.window.webContents.focus();
      pane.window.webContents.send(IPC_CHANNELS.browserEditGroup, group);
    };

    /** The person is done with the drawn menu `id`: picked `chosen`, or closed it. */
    const menuDone = (id: string, chosen: number | null) => {
      const menu = drawnMenu;
      if (menu === null || menu.id !== id) return;
      drawnMenu = null;
      const entry = chosen === null ? undefined : entriesInOrder(menu.entries)[chosen];
      const picked = entry?._tag === "item" && entry.enabled ? entry : null;
      picked?.run();
      menu.done(picked);
    };

    /** Gives `ref`'s page the keys again, at once if it is drawn, else once it is. */
    const focusPage = (ref: BrowserTabRef) => {
      const tab = browser.tab(ref);
      const pane = paneOf(ref);
      if (pane === undefined || !pane.window.isFocused()) return;
      if (tab !== undefined && drawn(ref)) tab.contents.focus();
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
      // On a Mac, a field's menu sets the way its text runs, checked as it runs now, as Chrome's.
      if (process.platform === "darwin" && params.isEditable) {
        runFork(
          Effect.map(writingDirectionOf(tab.contents), (direction) =>
            drawPageMenu(ref, params, direction),
          ),
        );
        return;
      }
      drawPageMenu(ref, params, null);
    };

    /** Draws the page's menu for `params` in `ref`'s window, the way the field's text runs given on a Mac. */
    const drawPageMenu = (
      ref: BrowserTabRef,
      params: ContextMenuParams,
      writingDirection: WritingDirection | null,
    ) => {
      const tab = browser.tab(ref);
      const pane = paneOf(ref);
      if (tab === undefined || pane === undefined || pane.window.isDestroyed()) return;
      if (tab.contents.isDestroyed()) return;
      const { navigationHistory } = tab.contents;
      const platform = process.platform;
      const items = pageMenu(
        params,
        {
          private: tab.private,
          canGoBack: navigationHistory.canGoBack(),
          canGoForward: navigationHistory.canGoForward(),
          searchEngine: defaultEngine(addressBar).name,
          translation:
            tab.private ||
            extensions.state().unavailable !== null ||
            !translatable(
              tab.contents.getURL(),
              framesOf(tab.contents).map((frame) => frame.url),
            )
              ? null
              : translateWay(extensions.state().extensions)._tag === "store"
                ? "addTranslator"
                : "translate",
          askable: askableOn(ref),
          topFrame: params.frame === null || params.frame.parent === null,
        },
        {
          platform: platform === "darwin" || platform === "win32" ? platform : "linux",
          emoji: app.isEmojiPanelSupported(),
          spelling: { languages: spelling ?? [i18n().locale] },
          writingDirection,
        },
        i18n(),
      );
      const extensionRows = extensions.menuRows(tab.contents, params);
      /**
       * The rows after which the page does not take the keys back at once: an ask, which takes
       * the person to their conversation until they come back to the window, the translation
       * row, whose popup, extensions page or new tab takes them, and which gives them back
       * itself when none can come, and the system's emoji picker, which types into the field
       * once the page has them.
       */
      const away = new Set<MenuEntry>();
      const entryOf = (item: PageMenuLeaf): DrawnMenuLeaf => {
        if (item._tag !== "item") return item;
        const { action } = item;
        const leaves = action._tag === "ask" || action._tag === "translate";
        const entry: DrawnMenuLeaf = {
          _tag: "item",
          label: item.label,
          enabled: item.enabled,
          ...(item.checked === undefined ? {} : { checked: item.checked }),
          run: () => {
            // An edit is the focused field's: the page has the keys back before it.
            if (!leaves && !tab.contents.isDestroyed()) tab.contents.focus();
            perform(ref, action, params);
          },
        };
        if (leaves) away.add(entry);
        return entry;
      };
      const entries = items.map((item: PageMenuItem): MenuEntry =>
        item._tag === "submenu"
          ? { _tag: "submenu", label: item.label, rows: item.items.map(entryOf) }
          : entryOf(item),
      );
      // At the point the person clicked, or the one the page gives for their menu key: the
      // page's point is in its view, which lies where the window draws the tab, in the window's
      // pixels; the window's page counts in its own CSS pixels.
      const view = tab.view.getBounds();
      const zoom = pane.window.webContents.getZoomFactor();
      drawMenu(
        ref,
        { x: (view.x + params.x) / zoom, y: (view.y + params.y) / zoom },
        // The extensions' rows after the app's own, as many as the drawn menu holds.
        fitted([...entries, ...extensionRows], MAX_MENU_ROWS),
        // The person stays on the page, but for an ask: the page has the keys again.
        (picked) => {
          if (picked === null || !away.has(picked)) focusPage(ref);
        },
      );
    };

    /** Whether the person lets the site of `url` send notifications. */
    const notifies = (url: string) => {
      const origin = siteOrigin(url);
      return permissions
        .sites()
        .some((site) => site.origin === origin && allowsNotifications(site));
    };
    /** Tabs of an earlier launch with something to do unseen: they wake without being used. */
    const working = yield* Queue.unbounded<BrowserTabRef>();
    // One at a time, and behind what loads for the person: each waits its turn.
    yield* Effect.sleep(WORKING_AFTER).pipe(
      Effect.andThen(
        Effect.forever(
          Effect.gen(function* () {
            const ref = yield* Queue.take(working);
            for (const { contents } of browser.tabs())
              yield* Effect.timeoutOption(loaded(contents), WORKING_LOADS);
            yield* browser.wake(ref).pipe(Effect.timeoutOption(WORKING_LOADS), Effect.ignore);
          }),
        ),
      ),
      Effect.forkScoped,
    );

    /**
     * Opens again `keptWindow`, a window a launch kept, in a window of its
     * own: its shared tabs under their refs, in their order, pinned, grouped
     * and muted as they were, with its tab in front in front, put away where
     * it was until it is shown. Each sleeps until it is used, and opens then
     * on its pages, but a pinned one, or one of a site that may send
     * notifications, opens by itself in a while; a tab open already, as one a bot opened again meanwhile,
     * stays where it is. Answers the window, or `null` when it held no other.
     */
    const bringBack = (keptWindow: SessionWindow): BrowserWindowId | null => {
      const coming = keptWindow.tabs.filter(
        (kept) => strip.at(kept.ref) === undefined && browser.restore(kept),
      );
      if (coming.length === 0) return null;
      const id = strip.newWindow("shared");
      strip.name(id, keptWindow.name);
      if (keptWindow.place !== null) places.set(id, keptWindow.place);
      for (const [index, kept] of coming.entries()) {
        const { ref } = kept;
        strip.openedByPerson(ref, "shared", null, id);
        if (kept.pinned) strip.pin(ref, true);
        // Open while its tabs come back: it collapses again once they all have.
        const group = keptWindow.groups.find((each) => each.id === kept.group);
        if (group !== undefined && !kept.pinned) strip.join(ref, { ...group, collapsed: false });
        strip.move(ref, index, kept.pinned ? null : (group?.id ?? null));
        strip.navigated(ref, kept.url);
        if (kept.internal !== null) strip.showPage(ref, kept.internal);
        if (keptWindow.front === ref) strip.put(ref);
        if (kept.url !== "" && (kept.pinned || notifies(kept.url))) Queue.offerUnsafe(working, ref);
      }
      for (const group of keptWindow.groups)
        if (group.collapsed) strip.editGroup(group.id, { collapsed: true });
      return id;
    };

    // The last run's shared tabs, as the person chose to start (`BrowserStartup`): open again in
    // their windows, the one used last last; or their windows kept among what was closed, the one
    // used last first, to open again whole. What it could open again is kept either way.
    if (tabsKept.saved !== null) {
      const saved = tabsKept.saved;
      const closedBefore = saved.closed.map((kept) => {
        switch (kept._tag) {
          case "tab":
            return { kind: "tab", index: kept.index, group: kept.group, tab: kept.tab } as const;
          case "group":
            return {
              kind: "group",
              index: kept.index,
              group: kept.group,
              tabs: kept.tabs,
            } as const;
          case "window":
            return { kind: "earlier", kept: kept.window } as const;
        }
      });
      if (!continuing) {
        strip.keepClosed([
          ...saved.windows
            .filter((kept) => kept.tabs.length > 0)
            .toReversed()
            .map((kept) => ({ kind: "earlier", kept }) as const),
          ...closedBefore,
        ]);
      } else {
        strip.keepClosed(closedBefore);
        for (const kept of saved.windows) {
          const id = bringBack(kept);
          if (id !== null) strip.used(id);
        }
      }
    }
    lastRunBack = true;

    // -----------------------------------------------------------------------
    // The person's commands

    /** What `entry` is, as the menus that reopen it name it. */
    const lastClosedKind = (entry: Closed | undefined) =>
      entry === undefined ? null : entry.kind === "earlier" ? "window" : entry.kind;

    /** Has `ref`'s window's page do what `shortcut` does there, as when it is pressed on `ref`. */
    const pressFor = (ref: BrowserTabRef, shortcut: BrowserShortcut) => {
      const window = paneOf(ref)?.window;
      if (window === undefined || window.isDestroyed()) return;
      // What it opens has the keys: Escape closes the downloads list, not the page.
      if (shortcutTakesTheKeys(shortcut)) window.webContents.focus();
      window.webContents.send(IPC_CHANNELS.browserShortcut, encodeShortcut({ shortcut, tab: ref }));
    };

    /** Does what the tab menu's row `does`, opened on `ref` in the window `id`. */
    const doTabMenu = (does: TabMenuAction, ref: BrowserTabRef, id: BrowserWindowId) => {
      switch (does._tag) {
        case "commands":
          for (const each of does.commands) command(each, id);
          return;
        case "shortcut":
          return pressFor(ref, does.shortcut);
        case "toWindow": {
          // The first goes, to a new window for none; the others after it, in their order.
          const [first, ...rest] = does.tabs;
          if (first === undefined) return;
          strip.moveTo(first, does.to, null);
          const into = strip.windowOf(first);
          if (into === undefined) return;
          for (const each of rest) strip.moveTo(each, into, null);
          return show(first);
        }
        case "toGroup": {
          // The first makes the group, for none, which the others join; a new one opens its editor.
          const [first, ...rest] = does.tabs;
          const group = first === undefined ? null : strip.group(first, does.group);
          if (group === null) return;
          for (const each of rest) strip.group(each, group);
          if (does.group === null) editGroup(group);
          return;
        }
      }
    };

    /** Opens `ref`'s own menu `at`, in the browser's window. */
    const tabMenu: Parameters<typeof makeCommand>[0]["tabMenu"] = (ref, at) => {
      const tab = tabNow(ref);
      const id = strip.windowOf(ref);
      if (tab === null || id === undefined) return;
      const tabMenuLeaf = (leaf: TabMenuLeaf): DrawnMenuLeaf =>
        leaf.kind === "separator"
          ? { _tag: "separator" }
          : {
              _tag: "item",
              label: leaf.label,
              enabled: leaf.enabled,
              ...(leaf.swatch === undefined ? {} : { swatch: leaf.swatch }),
              run: () => doTabMenu(leaf.does, ref, id),
            };
      const here = strip.order(id).flatMap((each) => tabNow(each) ?? []);
      const selected = strip.selected(id);
      // A tab among those selected acts for them all, any other for itself, as in Chrome.
      const selection = selected.includes(ref)
        ? selected.flatMap((each) => tabNow(each) ?? [])
        : [tab];
      const elsewhere = strip.byUse().flatMap((other): ReadonlyArray<OtherWindow> => {
        const pane = panes.get(other);
        // A tab goes only to a window of its own kind, and never into one that holds one tab.
        if (
          other === id ||
          strip.kindOf(other) !== strip.kindOf(id) ||
          strip.holdsOne(other) ||
          pane === undefined ||
          pane.window.isDestroyed()
        )
          return [];
        const front = strip.front(other);
        return [
          {
            id: other,
            name: strip.nameOf(other),
            front: front === null ? null : tabNow(front),
            tabs: strip.order(other).length,
          },
        ];
      });
      const entries = tabMenuOf(
        tab,
        selection,
        here,
        strip.groups(id),
        elsewhere,
        // A window of an earlier launch is a window, as the person reopens it.
        lastClosedKind(strip.recentlyClosed(strip.kindOf(id) ?? "shared")[0]),
        options.language.i18n(),
      );
      drawMenu(
        ref,
        at,
        entries.map((entry): MenuEntry =>
          entry.kind === "submenu"
            ? { _tag: "submenu", label: entry.label, rows: entry.entries.map(tabMenuLeaf) }
            : tabMenuLeaf(entry),
        ),
        () => undefined,
      );
    };

    /**
     * The browser, as J3 Browser opens it: the window used last comes forward
     * when one is open (one on its way shows by itself); otherwise every
     * window put away opens again on its tab in front, the one used last
     * last, so it is in front of the others; or a new window when there is
     * none: on the pages the browser starts on, the first time it opens since
     * the app started, else on a new tab.
     */
    const openOwnWindow = () => {
      const open = lastBrowserPane();
      if (open !== undefined) {
        if (open.revealed) bringForward(open.window);
        return;
      }
      // Only shared windows of the browser are put away: a private one's tabs close with it,
      // an app's window opens from its app, and a pop-up from its page.
      const away = strip
        .byUse()
        .filter(
          (id) =>
            strip.kindOf(id) === "shared" && !strip.holdsOne(id) && strip.order(id).length > 0,
        )
        .toReversed();
      const starting = !started;
      started = true;
      if (away.length === 0) {
        openFirstTab(starting && startup._tag === "pages" ? startup.pages : []);
        return;
      }
      for (const id of away) {
        const inFront = strip.front(id) ?? strip.order(id)[0];
        if (inFront !== undefined) show(inFront);
      }
    };

    /**
     * Whether closing `closing` closes the last private tab while a private download still comes
     * in, which the private partition's end would cancel.
     */
    const cancelsPrivateDownloads = (closing: ReadonlySet<BrowserTabRef>) =>
      downloads.privateComing() > 0 &&
      strip.all().every((ref) => browser.tab(ref)?.private !== true || closing.has(ref));

    /** A question about the private downloads is open: a close asked meanwhile is dropped. */
    let askingPrivate = false;
    /**
     * Carries out `close`, which closes `closing`, from `over`'s window. When that is the last
     * private tab while a private download still comes in, the person is asked first, as Chrome
     * asks before the last Incognito window closes then (Read, Chromium at 61594ac3,
     * `unload_controller.cc` and `download_in_progress_dialog_view.cc`): Cancel downloads cancels
     * them and closes; Continue downloading, the default, keeps the windows and the downloads,
     * and shows the downloads page in `over`'s window, as Chrome does.
     */
    const closingPrivate = (
      closing: ReadonlyArray<BrowserTabRef>,
      over: BrowserWindowId | undefined,
      close: () => void,
    ) => {
      if (!cancelsPrivateDownloads(new Set(closing))) return close();
      if (askingPrivate) return;
      askingPrivate = true;
      const words = options.language.i18n();
      const count = downloads.privateComing();
      const asking = {
        type: "question" as const,
        message: words.plural("desktopBrowser.privateDownloads.title", count),
        detail: words.plural("desktopBrowser.privateDownloads.detail", count),
        buttons: [
          words.plural("desktopBrowser.privateDownloads.cancel", count),
          words.t("desktopBrowser.privateDownloads.continue"),
        ],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
      };
      const window = over === undefined ? undefined : panes.get(over)?.window;
      const asked =
        window === undefined || window.isDestroyed()
          ? dialog.showMessageBox(asking)
          : dialog.showMessageBox(window, asking);
      void asked.then(({ response }) => {
        askingPrivate = false;
        if (response === 0) {
          // Cancelled now, so the closes that follow find none coming in and ask nothing.
          downloads.forgetPrivate();
          close();
          return;
        }
        for (const ref of closing) browser.tab(ref)?.dialogs.stays();
        if (over !== undefined && strip.kindOf(over) === "private")
          command({ _tag: "openPage", page: "downloads" }, over);
      });
    };

    const everyTab = () => browser.tabs().map(({ ref }) => ref);
    /** The tabs of `refs` whose pages must say whether they may be left, as they hold what someone did there. */
    const askedFirst = (refs: ReadonlyArray<BrowserTabRef>) =>
      refs.filter((ref) => browser.tab(ref)?.dialogs.asksFirst() === true);
    /**
     * Whether the page of `ref` may be left. One that objects comes in front of the person, who
     * leaves it or stays.
     */
    const mayLeave = (ref: BrowserTabRef) =>
      Effect.suspend(
        () => browser.tab(ref)?.dialogs.mayClose(() => show(ref)) ?? Effect.succeed(true),
      );
    /**
     * Whether every page of `refs` may be left, asked one at a time, as Chrome asks before a
     * window closes: the first the person stays on ends it, and none has closed. One used, or
     * opened, while another was asked is asked too.
     */
    const leaveAll = Effect.fn("DesktopBrowser.leaveAll")(function* (
      refs: () => ReadonlyArray<BrowserTabRef>,
    ) {
      const left: Array<BrowserTabRef> = [];
      for (;;) {
        const [next] = askedFirst(refs());
        if (next === undefined) return true;
        if (!(yield* mayLeave(next))) break;
        left.push(next);
      }
      for (const ref of left) browser.tab(ref)?.dialogs.stays();
      return false;
    });
    let lastQuit = 0;
    /** Whether the app may close, for the last to ask: one still waiting as another asks gives way to it. */
    const mayQuit = Effect.suspend(() => {
      const mine = ++lastQuit;
      return Effect.map(leaveAll(everyTab), (leave) => leave && mine === lastQuit);
    });
    /** Closes `refs`, as the person closes them (`closeTabs` among the commands). */
    const closeTabs = (refs: ReadonlyArray<BrowserTabRef>, closing?: () => void) => {
      const close = (ref: BrowserTabRef) => {
        if (strip.at(ref)?.crashed != null) tabGone(ref, null);
        else runFork(browser.close(ref));
      };
      const closeThese = (going: ReadonlyArray<BrowserTabRef>) => {
        const first = going[0];
        if (first === undefined) return;
        closingPrivate(going, strip.windowOf(first), () => {
          if (going.length === refs.length) closing?.();
          for (const ref of going) close(ref);
        });
      };
      const holding = askedFirst(refs);
      if (holding.length === 0) return closeThese(refs);
      runFork(
        Effect.gen(function* () {
          const kept = new Set<BrowserTabRef>();
          for (const ref of holding) if (!(yield* mayLeave(ref))) kept.add(ref);
          closeThese(refs.filter((ref) => !kept.has(ref)));
        }),
      );
    };

    /**
     * Closes `id`'s window, as the person closes it. A private window put away, as on its way
     * still, has its tabs closed all the same: none is left with no window to show it.
     */
    const closeWindow = (id: BrowserWindowId) => {
      const pane = panes.get(id);
      if (pane !== undefined && !pane.window.isDestroyed()) pane.window.close();
      else if (strip.kindOf(id) === "private") closeTabs([...strip.order(id)]);
    };

    // -----------------------------------------------------------------------
    // Sites installed as apps (decision 0175)

    /** Moves `ref` to a new window of the installed app `appId`, which opens on it. */
    const intoApp = (ref: BrowserTabRef, appId: BrowserAppId) => {
      const id = strip.newAppWindow(appId);
      strip.moveTo(ref, id, null);
      if (strip.windowOf(ref) !== id) {
        strip.dropEmpty(id);
        return;
      }
      show(ref);
    };

    const apps = {
      install: (ref: BrowserTabRef, name: string) => {
        const tab = browser.tab(ref);
        if (tab === undefined || tab.private) return;
        runFork(
          Effect.map(webApps.install(ref, tab.contents, name), (made) => {
            if (made === null) return;
            tellAppsChanged();
            // As Chrome's: the page goes on in the app's window.
            if (strip.at(ref) !== undefined) intoApp(ref, made.id);
          }),
        );
      },
      openInApp: (ref: BrowserTabRef) => {
        const tab = browser.tab(ref);
        if (tab === undefined || tab.private) return;
        const asApp = webApps.of(ref, shownUrl(tab.contents));
        if (asApp?._tag === "installed") intoApp(ref, asApp.app);
      },
      openElsewhere: (ref: BrowserTabRef) => {
        const tab = browser.tab(ref);
        if (tab !== undefined) runFork(otherBrowsers.open(tab));
      },
      openInBrowser: (ref: BrowserTabRef) => {
        const id = strip.windowOf(ref);
        if (id === undefined || strip.appOf(id) === null) return;
        strip.moveTo(ref, strip.lastUsed("shared"), null);
        show(ref);
      },
      launch: (appId: BrowserAppId) =>
        runFork(
          Effect.gen(function* () {
            const installed = webApps.get(appId);
            // A shortcut left behind by an app uninstalled meanwhile opens the browser.
            if (installed === undefined) return openOwnWindow();
            const id = strip.newAppWindow(appId);
            const tab = yield* browser
              .openForPerson({ private: false })
              .pipe(Effect.onError(() => Effect.sync(() => strip.dropEmpty(id))));
            strip.openedByPerson(tab.ref, "shared", null, id);
            show(tab.ref);
            tab.go(
              installed.start,
              () => void tab.contents.loadURL(installed.start).catch(() => undefined),
            );
          }).pipe(Effect.catch((error) => Effect.logWarning("Opening an app failed", error))),
        ),
      uninstall: (appId: BrowserAppId) => {
        // Its windows close with it, as Chrome's do, and their tabs with them.
        for (const id of strip.windows()) {
          if (strip.appOf(id) !== appId) continue;
          const pane = panes.get(id);
          if (pane !== undefined && !pane.window.isDestroyed()) pane.window.close();
          else closeTabs([...strip.order(id)]);
        }
        runFork(Effect.map(webApps.uninstall(appId), tellAppsChanged));
      },
    };

    /** Settings opens in the main window, where the browser's own are. */
    const sendToMain = commandSender(options.main);
    const openSettings = (at: BrowserSettingsAt) => {
      sendToMain({ _tag: "settings", at });
      bringForward(options.main);
    };

    const { command, openFirstTab } = makeCommand({
      browser,
      permissions,
      certificates,
      strip,
      downloads: (asked, from) => {
        const kind = kindOfSender(from);
        if (kind === null) return;
        const window = from === "main" ? options.main : panes.get(from)?.window;
        const tab = from === "main" ? null : strip.front(from);
        downloads.command(asked, kind, window === undefined ? null : { window, tab });
      },
      forgetDownloads: downloads.forget,
      openPopup: (tab, id) => {
        const askAgain = popups.take(tab.ref, id);
        if (askAgain === null) return;
        // The person's doing, so it comes in front of them.
        runFork(Effect.andThen(browser.personUsed(tab.ref), Effect.promise(askAgain)));
      },
      history,
      searchEngine: () => defaultEngine(addressBar).url,
      searchEngines: {
        setDefault: (engine) => changeSearch((now) => withDefaultEngine(now, engine)),
        save: (draft) => changeSearch((now) => withEngine(now, draft)),
        remove: (engine) => changeSearch((now) => withoutEngine(now, engine)),
        suggest: (on) => changeSearch((now) => ({ ...now, suggest: on })),
      },
      fullUrls: (on) => changeSearch((now) => ({ ...now, fullUrls: on })),
      clipboardText: () =>
        clipboard.readText().then(
          (text) => pastedText(text).slice(0, MAX_PASTED),
          () => "",
        ),
      editField: (from, edit) => {
        const contents =
          from === "main" ? options.main.webContents : panes.get(from)?.window.webContents;
        if (contents === undefined || contents.isDestroyed()) return;
        FIELD_EDITS[edit](contents);
      },
      clearCache: () => electronSession.fromPartition(BROWSER_PARTITION).clearCache(),
      show,
      select,
      closeCrashed: (ref) => tabGone(ref, null),
      revive: (ref, to) => {
        const at = strip.at(ref);
        const id = strip.windowOf(ref);
        if (at === undefined || at.crashed === null || id === undefined) return;
        runFork(
          browser
            .revive({
              ref,
              private: strip.kindOf(id) === "private",
              // A typed address opens alone; else its pages come back, the one it was on shown.
              url: to?.url ?? at.url,
              bare: to?.bare ?? false,
              history: to === null ? at.crashed.history : null,
            })
            .pipe(
              Effect.andThen(() =>
                Effect.sync(() => {
                  // In front, it comes back where the person looks.
                  const id = strip.windowOf(ref);
                  if (id !== undefined && strip.front(id) === ref) show(ref);
                }),
              ),
              Effect.catch((error) => Effect.logWarning("Reloading a crashed tab failed", error)),
            ),
        );
      },
      reopenEarlier: (kept) => {
        const id = bringBack(kept);
        const inFront = id === null ? null : strip.front(id);
        if (inFront !== null) show(inFront);
      },
      personWindow,
      editGroup,
      tabMenu,
      menuDone,
      showAutofill: autofill.show,
      overlayLook: statusBubble.look,
      openWindow: openOwnWindow,
      closeWindow: (id) => closeWindow(id),
      closeWindows: (kind, from) => {
        const ofKind = () => strip.windows().filter((id) => strip.kindOf(id) === kind);
        const tabs = () => ofKind().flatMap((id) => strip.order(id));
        const close = () => {
          for (const id of ofKind()) closeWindow(id);
        };
        // A shared window put away keeps its tabs.
        if (kind === "shared") return close();
        // Every private window at once asks once, before any of them closes: what their pages
        // hold, then their downloads.
        runFork(
          Effect.map(leaveAll(tabs), (leave) => {
            if (leave) closingPrivate(tabs(), from === "main" ? undefined : from, close);
          }),
        );
      },
      closeTabs,
      dragTab,
      openSettings,
      zoomed,
      savePage,
      savePdf,
      qrCode,
      share,
      devTools: (ref) => {
        const tab = browser.tab(ref);
        if (tab === undefined) return;
        if (devTools.dockOf(ref) === null) devTools.open(ref, tab.contents, devToolsKept.dock);
        else devTools.close(ref);
      },
      devToolsDock: (ref, dock) => {
        keepDevTools({ ...devToolsKept, dock });
        devTools.dock(ref, dock);
      },
      devToolsSize: (size) => {
        keepDevTools({ ...devToolsKept, size });
        changed();
      },
      endProcess,
      fullscreen,
      reader: readIn,
      readMedia: () => {
        for (const ref of media.keys()) mediaReaders.get(ref)?.();
      },
      homePage: () => home.page,
      focusPage,
      caret: (asked) => {
        runFork(
          settings
            .update((now) => ({ ...now, browserCaret: asked }))
            .pipe(
              Effect.asVoid,
              Effect.catch((error) => Effect.logWarning("Keeping caret browsing failed", error)),
            ),
        );
      },
      changed,
      runFork,
      extensions,
      apps,
    });

    // -----------------------------------------------------------------------
    // Tabs unused for long sleep (sleep.ts)

    yield* sleepUnused({
      tabs: () => browser.tabs().map(({ ref }) => ref),
      tab: (ref) => {
        const tab = browser.tab(ref);
        const now = tabNow(ref);
        const id = strip.windowOf(ref);
        if (tab === undefined || now === null || id === undefined || tab.contents.isDestroyed())
          return null;
        const { contents } = tab;
        return {
          ref,
          inFront: panes.has(id) && strip.front(id) === ref,
          inUse: tab.painted() || now.botOn || browser.helpWaits(ref),
          audible: now.audible,
          needed: pageNeeded(now, {
            edited: tab.edited(),
            sending: tab.sending(),
            holding: permissions.holding(ref),
            watched: tab.painted() || contents.isBeingCaptured() || downloads.comingFrom(ref),
            pdf: framesOf(contents).some((frame) => isPdfViewer(frame.url)),
            alone: strip.holdsOne(id),
            keptAwake: keptAwake.has(ref),
            helpWaits: browser.helpWaits(ref),
            sent: tab.sent(),
            opener: browser.heldByOpener(ref),
          }),
          tells: retitled.has(ref) || (now.site !== null && allowsNotifications(now.site)),
        };
      },
      memoryLow: () => memoryLow(process.getSystemMemoryInfo()),
      sleep: browser.sleep,
    }).pipe(Effect.forkScoped);

    // -----------------------------------------------------------------------
    // The link to the server

    const link = yield* FiberHandle.make<void, never>();
    let linkedAs: {
      readonly server: ServerOrigin;
      readonly key: string;
      readonly token: Redacted.Redacted<string>;
    } | null = null;
    const unlink = Effect.suspend(() => {
      linkedAs = null;
      return Effect.andThen(FiberHandle.clear(link), SubscriptionRef.set(serverLink, null));
    });
    // The tabs end as the app quits, but the person closed none of them: the server keeps them,
    // waiting for the next launch to open them again, and hears of no tab closing.
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        const quitting = () => {
          appQuitting = true;
          runFork(unlink);
        };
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
      yield* SubscriptionRef.set(serverLink, {
        server: asked.server,
        device: asked.deviceId,
        token,
      });
      yield* FiberHandle.run(
        link,
        linkToServer({
          origin: asked.server,
          path: HTTP_PATHS.browserHost,
          token,
          // Each connection is a link of its own, with its own hello.
          serve: (socket) =>
            Effect.scoped(
              Effect.flatMap(browser.hostFor(asked.deviceId), (host) =>
                serveHostOnSocket(host, socket),
              ),
            ),
          refused: refuses(asked.server, token),
          onRefused: Effect.andThen(
            forgetSignIns,
            Effect.andThen(
              Effect.sync(() => {
                linkedAs = null;
              }),
              SubscriptionRef.set(serverLink, null),
            ),
          ),
          ended: (end) => Effect.logDebug("The browser's link to the server ended", end),
        }),
      );
    });

    // -----------------------------------------------------------------------
    // The windows' pages

    /** The window `event` came from, if it is one of the app's own pages there. */
    const senderOf = (event: IpcMainEvent | IpcMainInvokeEvent): Sender | null => {
      if (!options.fromApp(event)) return null;
      if (!options.main.isDestroyed() && options.main.webContents === event.sender) return "main";
      for (const pane of panes.values()) {
        if (!pane.window.isDestroyed() && pane.window.webContents === event.sender) return pane.id;
      }
      return null;
    };

    /** The engine's suggestions each window waits for, which its next ask calls off. */
    const asking = new Map<Sender, AbortController>();
    const calledOff = (from: Sender) => {
      asking.get(from)?.abort();
      asking.delete(from);
    };
    const suggestFetch = electronFetchUpTo(SUGGEST_BODY_LIMIT);
    /**
     * What `engine` suggests for `text`, asked for `from`, without its
     * cookies: none for an engine with no suggestions, and when it does not
     * answer in time, or at all.
     */
    const askEngine = async (
      from: Sender,
      engine: SearchEngine,
      text: string,
    ): Promise<ReadonlyArray<string>> => {
      calledOff(from);
      const template = suggestUrlOf(engine);
      if (template === null) return [];
      const controller = new AbortController();
      asking.set(from, controller);
      try {
        const response = await suggestFetch(suggestAddress(template, text), {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(SUGGEST_TIMEOUT_MS)]),
        });
        return response.ok ? suggestedIn(await response.json()) : [];
      } catch {
        // Offline, slow, called off or answered in another shape: the list does without them.
        return [];
      } finally {
        if (asking.get(from) === controller) asking.delete(from);
      }
    };

    yield* Effect.acquireRelease(
      Effect.sync(() => {
        ipcMain.on(IPC_CHANNELS.browserLink, (event, raw: unknown) => {
          const decoded = decodeLink(raw);
          // The main window's page is the one signed in to the server.
          if (senderOf(event) !== "main" || Option.isNone(decoded)) return;
          runFork(linkTo(decoded.value));
        });
        ipcMain.handle(IPC_CHANNELS.browserState, (event) => {
          const from = senderOf(event);
          return from === null ? null : encodeState(stateNow()(from === "main" ? null : from));
        });
        ipcMain.handle(IPC_CHANNELS.browserExtensions, (event) =>
          senderOf(event) === null ? null : encodeExtensions(extensions.state()),
        );
        ipcMain.handle(IPC_CHANNELS.browserExtensionErrors, (event, raw: unknown) => {
          const id = decodeExtensionId(raw);
          return senderOf(event) === null || Option.isNone(id)
            ? null
            : encodeExtensionErrors(extensions.errors(id.value));
        });
        ipcMain.handle(IPC_CHANNELS.browserExtensionButtons, (event, raw: unknown) => {
          const tab = decodeTabId(raw);
          return senderOf(event) === null || Option.isNone(tab)
            ? null
            : encodeButtons(extensions.buttons(tab.value));
        });
        ipcMain.handle(IPC_CHANNELS.browserExtensionSites, (event, raw: unknown) => {
          const tab = decodeTabId(raw);
          if (senderOf(event) === null || Option.isNone(tab)) return null;
          const here = extensions.sitesHere(tab.value);
          return here === null ? null : encodeSitesHere(here);
        });
        ipcMain.on(IPC_CHANNELS.browserExtensionPressed, (event, raw: unknown) => {
          const press = decodePress(raw);
          if (senderOf(event) !== null && Option.isSome(press))
            extensions.pressed(press.value.extension, press.value.tab);
        });
        ipcMain.on(IPC_CHANNELS.browserCommand, (event, raw: unknown) => {
          const decoded = decodeCommand(raw);
          const from = senderOf(event);
          if (from !== null && Option.isSome(decoded)) command(decoded.value, from);
        });
        ipcMain.handle(IPC_CHANNELS.browserPreview, (event, raw: unknown) => {
          const decoded = decodeRef(raw);
          if (senderOf(event) === null || Option.isNone(decoded)) return null;
          const image = previews.get(decoded.value);
          return image === undefined ? null : encodeStill({ tab: decoded.value, image });
        });
        // Only a browser window's page lays out a tab, its own.
        ipcMain.on(IPC_CHANNELS.browserPlace, (event, raw: unknown) => {
          const decoded = decodePlacement(raw);
          const from = senderOf(event);
          const pane = from === null || from === "main" ? undefined : panes.get(from);
          if (pane === undefined || Option.isNone(decoded)) return;
          // A tab laid out elsewhere, or covered, has its list close: it was under its field.
          const before = pane.placement;
          const after = decoded.value;
          const front = strip.front(pane.id);
          if (
            front !== null &&
            (after.covered ||
              before.bounds?.x !== after.bounds?.x ||
              before.bounds?.y !== after.bounds?.y ||
              before.bounds?.width !== after.bounds?.width ||
              before.bounds?.height !== after.bounds?.height)
          )
            autofill.hide(front);
          pane.placement = decoded.value;
          laidOut(pane);
          draw();
        });
        // Only a browser window's page has bubbles, over its own tab.
        ipcMain.on(IPC_CHANNELS.browserBubble, (event, raw: unknown) => {
          const decoded = decodeBubble(raw);
          const from = senderOf(event);
          const pane = from === null || from === "main" ? undefined : panes.get(from);
          if (pane !== undefined && Option.isSome(decoded)) pane.bubbles.place(decoded.value);
        });
        // What is selected in a tab, for a browser window's find box.
        ipcMain.handle(IPC_CHANNELS.browserSelection, (event, raw: unknown) => {
          const decoded = decodeRef(raw);
          const from = senderOf(event);
          const tab =
            Option.isNone(decoded) || from === null || from === "main"
              ? undefined
              : browser.tab(decoded.value);
          if (tab === undefined) return "";
          return tab.contents
            .executeJavaScriptInIsolatedWorld(ISOLATED_WORLD.find, [{ code: SELECTED_TEXT }])
            .then(
              (text: unknown) =>
                Option.getOrElse(decodeType(text), () => "").slice(0, MAX_SELECTION_FOUND),
              () => "",
            );
        });
        // Only a browser window's page lays out a side panel, its own.
        ipcMain.on(IPC_CHANNELS.browserExtensionPanelPlace, (event, raw: unknown) => {
          const decoded = decodePanelPlacement(raw);
          const from = senderOf(event);
          const pane = from === null || from === "main" ? undefined : panes.get(from);
          if (pane === undefined || Option.isNone(decoded)) return;
          pane.panel = decoded.value;
          draw();
        });
        // Only the main window's page: its conversation's client knows who is on the tabs.
        ipcMain.on(IPC_CHANNELS.browserPresence, (event, raw: unknown) => {
          const decoded = decodePresence(raw);
          if (senderOf(event) === "main" && Option.isSome(decoded)) {
            presence = decoded.value;
            runFork(browser.presence(decoded.value));
          }
        });
        ipcMain.on(IPC_CHANNELS.browserLastBot, (event, raw: unknown) => {
          const decoded = decodeLastBot(raw);
          if (senderOf(event) === "main" && Option.isSome(decoded)) lastBot = decoded.value;
        });
        // Only a browser window's page: its task manager.
        ipcMain.handle(IPC_CHANNELS.browserTasks, (event) => {
          const from = senderOf(event);
          return from === null || from === "main" ? null : encodeTasks(tasksNow());
        });
        ipcMain.handle(IPC_CHANNELS.browserHome, (event) =>
          senderOf(event) === "main" ? encodeHome(home) : null,
        );
        ipcMain.handle(IPC_CHANNELS.setBrowserHome, (event, raw: unknown) => {
          const decoded = decodeHome(raw);
          if (senderOf(event) !== "main" || Option.isNone(decoded)) return null;
          return runPromise(
            settings
              .update((now) => ({ ...now, browserHome: decoded.value }))
              .pipe(
                Effect.map((now) => encodeHome(now.browserHome)),
                Effect.catch((error) =>
                  Effect.as(
                    Effect.logWarning("Keeping the browser's home failed", error),
                    encodeHome(home),
                  ),
                ),
              ),
          );
        });
        ipcMain.handle(IPC_CHANNELS.browserSpelling, (event) =>
          senderOf(event) === "main" ? encodeSpelling({ chosen: spelling }) : null,
        );
        ipcMain.handle(IPC_CHANNELS.setBrowserSpelling, (event, raw: unknown) => {
          const decoded = decodeSpelling(raw);
          if (senderOf(event) !== "main" || Option.isNone(decoded)) return null;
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
        ipcMain.handle(IPC_CHANNELS.browserConnections, (event) =>
          senderOf(event) === "main" ? encodeConnections(connections) : null,
        );
        ipcMain.handle(IPC_CHANNELS.setBrowserConnections, (event, raw: unknown) => {
          const decoded = decodeConnections(raw);
          if (senderOf(event) !== "main" || Option.isNone(decoded)) return null;
          return runPromise(
            settings
              .update((now) => ({ ...now, browserConnections: decoded.value }))
              .pipe(
                Effect.map((now) => encodeConnections(now.browserConnections)),
                Effect.catch((error) =>
                  Effect.as(
                    Effect.logWarning("Keeping how the browser connects failed", error),
                    encodeConnections(connections),
                  ),
                ),
              ),
          );
        });
        ipcMain.handle(IPC_CHANNELS.browserStartup, (event) =>
          senderOf(event) === "main" ? encodeStartup(startup) : null,
        );
        ipcMain.handle(IPC_CHANNELS.setBrowserStartup, (event, raw: unknown) => {
          const decoded = decodeStartup(raw);
          if (senderOf(event) !== "main" || Option.isNone(decoded)) return null;
          return runPromise(
            settings
              .update((now) => ({ ...now, browserStartup: decoded.value }))
              .pipe(
                Effect.map((now) => {
                  startup = now.browserStartup;
                  return encodeStartup(startup);
                }),
                Effect.catch((error) =>
                  Effect.as(
                    Effect.logWarning("Keeping how the browser starts failed", error),
                    encodeStartup(startup),
                  ),
                ),
              ),
          );
        });
        ipcMain.handle(IPC_CHANNELS.browserSuggest, async (event, raw: unknown) => {
          const decoded = decodeSuggest(raw);
          const from = senderOf(event);
          const kind = from === null ? null : kindOfSender(from);
          if (from === null || kind === null || Option.isNone(decoded)) return null;
          const asked = decoded.value;
          const engine = defaultEngine(addressBar);
          const keyword = addressBar.engines.find((each) => each.id === asked.keyword) ?? null;
          // Nothing typed in a private window goes to the engine, as Chrome asks none from
          // Incognito (Read, Chromium at 9d5b89bf, `SearchProvider::CreateSuggestLoader`).
          const typedOn = asked.on === null ? null : tabNow(asked.on);
          // What may be private goes only to an engine the person chose by its shortcut, as in Chrome.
          const mayAskEngine =
            asked.searches &&
            addressBar.suggest &&
            kind === "shared" &&
            typedOn !== null &&
            !typedOn.private &&
            asked.text.trim() !== "" &&
            (keyword !== null || mayAsk(asked.text));
          if (!mayAskEngine) calledOff(from);
          const searches = mayAskEngine ? await askEngine(from, keyword ?? engine, asked.text) : [];
          // The open tabs of the windows of this one's kind alone, as Chrome offers only tabs of
          // the same profile and anonymity (Read, Chromium at 8758e8b9, `TabMatcherDesktop`).
          // The shared history, read and never added to from a private window, as Incognito's.
          // The tab typed on is where the person already is: no row offers to go to it.
          const tabs = strip.all().flatMap((ref) => {
            const tab = ref === asked.on ? null : tabNow(ref);
            return tab === null || tab.private !== (kind === "private") ? [] : [tab];
          });
          return encodeSuggestions(
            suggestionsFor(asked.text, asked.complete, {
              tabs,
              history: history.history(),
              bookmarks: asked.bookmarks,
              iconOf: browser.siteIcon,
              search: { engines: addressBar.engines, engine, keyword },
              searches,
            }),
          );
        });
        // Only a browser window's page takes a screenshot or reads aloud, and only of a tab of
        // its own.
        const tabOfSender = (event: IpcMainEvent | IpcMainInvokeEvent, ref: BrowserTabRef) => {
          const from = senderOf(event);
          const pane = from === null || from === "main" ? undefined : panes.get(from);
          return pane !== undefined && paneOf(ref) === pane;
        };
        ipcMain.handle(IPC_CHANNELS.browserScreenshotTake, (event, raw: unknown) => {
          const decoded = decodeScreenshotRequest(raw);
          if (Option.isNone(decoded) || !tabOfSender(event, decoded.value.tab)) return null;
          return runPromise(
            takeScreenshot(decoded.value.tab, decoded.value.area).pipe(
              Effect.map(encodeScreenshotTaken),
            ),
          );
        });
        ipcMain.on(IPC_CHANNELS.browserScreenshotKeep, (event, raw: unknown) => {
          const decoded = decodeScreenshotKeep(raw);
          if (Option.isNone(decoded) || !tabOfSender(event, decoded.value.tab)) return;
          const { tab, png, to } = decoded.value;
          keepScreenshot(tab, png, to);
        });
        // Only a browser window's page previews a print, of a tab of its own.
        const printPane = (event: IpcMainEvent | IpcMainInvokeEvent) => {
          const from = senderOf(event);
          return from === null || from === "main" ? undefined : panes.get(from);
        };
        ipcMain.handle(IPC_CHANNELS.browserPrinters, (event) => {
          const pane = printPane(event);
          const front = pane === undefined ? null : strip.front(pane.id);
          const tab = front === null ? undefined : browser.tab(front);
          if (tab === undefined) return encodePrinters([]);
          return runPromise(printPreview.printers(tab.contents).pipe(Effect.map(encodePrinters)));
        });
        ipcMain.handle(IPC_CHANNELS.browserPrintPreview, (event, raw: unknown) => {
          const decoded = decodePrintRequest(raw);
          const pane = printPane(event);
          if (pane === undefined || Option.isNone(decoded)) return null;
          const { tab: ref, settings } = decoded.value;
          const tab = browser.tab(ref);
          if (tab === undefined || paneOf(ref) !== pane)
            return encodePrintResult({ _tag: "failed" });
          // Looking at the page, not using it: a bot on the tab goes on.
          return runPromise(
            printPreview
              .show(pane.window, tab.contents, settings)
              .pipe(Effect.map(encodePrintResult)),
          );
        });
        ipcMain.on(IPC_CHANNELS.browserPrint, (event, raw: unknown) => {
          const decoded = decodePrintRequest(raw);
          const pane = printPane(event);
          if (pane === undefined || Option.isNone(decoded)) return;
          const { tab, settings } = decoded.value;
          if (paneOf(tab) === pane) printTo(tab, settings);
        });
        ipcMain.on(IPC_CHANNELS.browserPrintPlace, (event, raw: unknown) => {
          const decoded = decodePrintPlace(raw);
          const pane = printPane(event);
          if (pane === undefined || Option.isNone(decoded)) return;
          const place = decoded.value;
          if (place === null || paneOf(place.tab) !== pane) {
            printPreview.close(pane.window);
            return;
          }
          // The page's CSS pixels, in the window's own: the page may be zoomed.
          const scale = pane.window.webContents.getZoomFactor();
          const { bounds } = place;
          printPreview.place(
            pane.window,
            bounds.width > 0 && bounds.height > 0
              ? {
                  x: Math.round(bounds.x * scale),
                  y: Math.round(bounds.y * scale),
                  width: Math.round(bounds.width * scale),
                  height: Math.round(bounds.height * scale),
                }
              : null,
          );
        });
        ipcMain.handle(IPC_CHANNELS.browserClipboard, async (event) => {
          if (senderOf(event) === null) return null;
          // What the clipboard holds, never the text: the page names its paste by it.
          const text = pastedText(await clipboard.readText().catch(() => ""));
          return encodeClipboard(
            text === "" ? "none" : addressTyped(text) === null ? "words" : "address",
          );
        });
        ipcMain.handle(IPC_CHANNELS.browserCertificate, async (event, raw: unknown) => {
          const decoded = decodeRef(raw);
          if (senderOf(event) === null || Option.isNone(decoded)) return null;
          const contents = browser.tab(decoded.value)?.contents;
          const certificate = contents === undefined ? null : await certificateOf(contents);
          return certificate === null
            ? null
            : encodeCertificate({ tab: decoded.value, ...certificate });
        });
        ipcMain.handle(IPC_CHANNELS.browserTabHistory, (event, raw: unknown) => {
          const decoded = decodeRef(raw);
          if (senderOf(event) === null || Option.isNone(decoded)) return null;
          const ref = decoded.value;
          const asleep = browser.asleep(ref);
          const contents = browser.tab(ref)?.contents;
          const kept =
            asleep !== undefined
              ? { pages: asleep.pages?.pages ?? [], index: asleep.pages?.index ?? 0 }
              : contents === undefined || contents.isDestroyed()
                ? null
                : {
                    pages: contents.navigationHistory.getAllEntries(),
                    index: contents.navigationHistory.getActiveIndex(),
                  };
          if (kept === null) return null;
          // Only for the lists' rows: an address too long to show whole is still gone to by its place.
          const entries = kept.pages.map((entry) => {
            const url = shown(entry.url).slice(0, 8192);
            return {
              url,
              title: entry.title.slice(0, 1024),
              icon: url === "" ? null : browser.siteIcon(url),
            };
          });
          return encodeTabHistory({
            tab: ref,
            entries,
            active: Math.max(0, kept.index),
          });
        });
        ipcMain.on(IPC_CHANNELS.browserReaderLook, (event, raw: unknown) => {
          const decoded = decodeReaderLook(raw);
          const from = senderOf(event);
          if (Option.isNone(decoded) || from === null || from === "main") return;
          readerLook.set(decoded.value);
          // Each window's controls show it, the one that set it too.
          const encoded = encodeReaderLook(decoded.value);
          for (const pane of panes.values()) {
            if (!pane.window.isDestroyed()) {
              pane.window.webContents.send(IPC_CHANNELS.browserReaderLookChanged, encoded);
            }
          }
          // Every article showing takes it at once, in its tab's turn.
          for (const [ref, on] of reading) {
            const tab = browser.tab(ref);
            if (!on || tab === undefined) continue;
            runFork(readerTurn(ref)(pageReader.look(tab.contents, decoded.value)));
          }
        });
        ipcMain.handle(IPC_CHANNELS.browserReaderLookNow, (event) =>
          senderOf(event) === null ? null : encodeReaderLook(readerLook.get()),
        );
        ipcMain.handle(IPC_CHANNELS.browserReaderText, (event, raw: unknown) => {
          const decoded = decodeReaderTextRequest(raw);
          if (Option.isNone(decoded) || !tabOfSender(event, decoded.value.tab)) return null;
          const tab = browser.tab(decoded.value.tab);
          if (tab === undefined || reading.get(decoded.value.tab) !== true) return null;
          return runPromise(Effect.map(pageReader.text(tab.contents), encodeReaderText));
        });
        ipcMain.on(IPC_CHANNELS.browserReaderMark, (event, raw: unknown) => {
          const decoded = decodeReaderMark(raw);
          if (Option.isNone(decoded) || !tabOfSender(event, decoded.value.tab)) return;
          const tab = browser.tab(decoded.value.tab);
          if (tab === undefined || reading.get(decoded.value.tab) !== true) return;
          runFork(pageReader.mark(tab.contents, decoded.value.at));
        });
        ipcMain.handle(IPC_CHANNELS.browserHistory, (event, raw: unknown) => {
          const decoded = decodeHistoryRequest(raw);
          if (senderOf(event) === null || Option.isNone(decoded)) return null;
          return encodeHistoryPage(
            historyPage(history.history(), decoded.value.text, decoded.value.before),
          );
        });
        ipcMain.handle(IPC_CHANNELS.browserDownloads, (event, raw: unknown) => {
          const decoded = decodeDownloadsRequest(raw);
          const from = senderOf(event);
          const kind = from === null ? null : kindOfSender(from);
          if (kind === null || Option.isNone(decoded)) return null;
          return encodeDownloadsPage({ downloads: downloads.find(decoded.value.text, kind) });
        });
      }),
      () =>
        Effect.sync(() => {
          ipcMain.removeAllListeners(IPC_CHANNELS.browserLink);
          ipcMain.removeHandler(IPC_CHANNELS.browserState);
          ipcMain.removeHandler(IPC_CHANNELS.browserExtensions);
          ipcMain.removeHandler(IPC_CHANNELS.browserExtensionErrors);
          ipcMain.removeHandler(IPC_CHANNELS.browserExtensionButtons);
          ipcMain.removeHandler(IPC_CHANNELS.browserExtensionSites);
          ipcMain.removeAllListeners(IPC_CHANNELS.browserExtensionPressed);
          ipcMain.removeAllListeners(IPC_CHANNELS.browserPresence);
          ipcMain.removeAllListeners(IPC_CHANNELS.browserLastBot);
          ipcMain.removeHandler(IPC_CHANNELS.browserSpelling);
          ipcMain.removeHandler(IPC_CHANNELS.browserTasks);
          ipcMain.removeHandler(IPC_CHANNELS.browserHome);
          ipcMain.removeHandler(IPC_CHANNELS.setBrowserHome);
          ipcMain.removeHandler(IPC_CHANNELS.setBrowserSpelling);
          ipcMain.removeHandler(IPC_CHANNELS.browserConnections);
          ipcMain.removeHandler(IPC_CHANNELS.setBrowserConnections);
          ipcMain.removeHandler(IPC_CHANNELS.browserStartup);
          ipcMain.removeHandler(IPC_CHANNELS.setBrowserStartup);
          ipcMain.removeAllListeners(IPC_CHANNELS.browserCommand);
          ipcMain.removeAllListeners(IPC_CHANNELS.browserPlace);
          ipcMain.removeAllListeners(IPC_CHANNELS.browserBubble);
          ipcMain.removeHandler(IPC_CHANNELS.browserSelection);
          ipcMain.removeAllListeners(IPC_CHANNELS.browserExtensionPanelPlace);
          ipcMain.removeHandler(IPC_CHANNELS.browserSuggest);
          ipcMain.removeHandler(IPC_CHANNELS.browserClipboard);
          ipcMain.removeHandler(IPC_CHANNELS.browserHistory);
          ipcMain.removeHandler(IPC_CHANNELS.browserScreenshotTake);
          ipcMain.removeAllListeners(IPC_CHANNELS.browserScreenshotKeep);
          ipcMain.removeHandler(IPC_CHANNELS.browserPrinters);
          ipcMain.removeHandler(IPC_CHANNELS.browserPrintPreview);
          ipcMain.removeAllListeners(IPC_CHANNELS.browserPrint);
          ipcMain.removeAllListeners(IPC_CHANNELS.browserPrintPlace);
          ipcMain.removeHandler(IPC_CHANNELS.browserDownloads);
          ipcMain.removeHandler(IPC_CHANNELS.browserCertificate);
          ipcMain.removeHandler(IPC_CHANNELS.browserTabHistory);
          ipcMain.removeAllListeners(IPC_CHANNELS.browserReaderLook);
          ipcMain.removeHandler(IPC_CHANNELS.browserReaderLookNow);
          ipcMain.removeHandler(IPC_CHANNELS.browserReaderText);
          ipcMain.removeAllListeners(IPC_CHANNELS.browserReaderMark);
          ipcMain.removeHandler(IPC_CHANNELS.browserPreview);
        }),
    );
    // A main page that loads again knows of no bot on a tab.
    options.main.webContents.on("did-start-navigation", (details) => {
      if (details.isMainFrame && !details.isSameDocument) {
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
        // The window opens on it, or comes forward with it in front.
        command({ _tag: "open", input: url }, "main");
      },
      openWindow: openOwnWindow,
      launchApp: apps.launch,
      apps: () => webApps.list().map(({ id, name }) => ({ id, name })),
      onAppsChanged: (listener) => {
        appsChanged.add(listener);
      },
      windowOpen: () => panes.size > 0,
      windows: () =>
        [...panes.values()].map((pane) => ({
          window: pane.window,
          private: strip.kindOf(pane.id) === "private",
        })),
      mayQuit,
      stays: Effect.sync(() => {
        for (const { dialogs } of browser.tabs()) dialogs.stays();
      }),
      holdsWork: Effect.gen(function* () {
        for (const { dialogs } of browser.tabs()) if (yield* dialogs.holdsWork) return true;
        return false;
      }),
      onWindowClosed: (listener) => {
        windowClosed.add(listener);
      },
      serverLink,
      history,
    };
  });
