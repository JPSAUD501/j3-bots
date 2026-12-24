// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BookmarksClient, ReadingListClient, TabGroupsClient } from "@j3-bots/client-runtime";
import {
  BOOKMARKS_BAR,
  BrowserTabRef,
  OTHER_BOOKMARKS,
  type SavedTabGroup,
} from "@j3-bots/contracts";
import {
  type BrowserShortcut,
  browserShortcutOf,
  browserStripRow,
  type DesktopBrowserCommand,
  type DesktopBrowserTab,
} from "@j3-bots/desktop-bridge";
import { useReadable } from "@j3-bots/client-runtime/react";
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { deferred } from "../../lib/deferred";
import { type DesktopBrowserBridge, hostedBridge } from "../../live/desktop";
import { type DesktopExtensionsBridge, useDesktopExtensions } from "../../live/desktopExtensions";
import { toggleBarShown, useBarShown } from "./bookmarks/barShown";
import { BookmarkAllTabsDialog } from "./bookmarks/BookmarkAllTabsDialog";
import { type BarSavedGroups, BookmarksBar } from "./bookmarks/BookmarksBar";
import { BookmarkStar } from "./bookmarks/BookmarkStar";
import {
  type BookmarkLink,
  bookmarkFor,
  bookmarkTitle,
  canBookmark,
  type PageToBookmark,
  pagesToBookmark,
  childrenOf,
  useBookmarks,
} from "./bookmarks/library";
import { onMac, onWindows } from "./controls";
import { CaretDialog } from "./CaretDialog";
import { PageDialog } from "./PageDialog";
import { DrawnMenu } from "./DrawnMenu";
import {
  type BrowserForms,
  type FormNotice,
  FormNoticeStrip,
  FormOfferStrip,
  offerOf,
  useAutofill,
} from "./forms";
import { useOverlayLook } from "./overlayLook";
import { ExtensionReviewDialog } from "./extensions/ExtensionReview";
import { ExtensionSidePanel } from "./extensions/SidePanel";
import { CLOSED_FIND, FindBar, type FindBox } from "./FindBar";
import { FullScreenNotice } from "./FullScreenNotice";
import { ClearDataDialog } from "./internal/ClearDataDialog";
import {
  type BrowserLogins,
  LeakDialog,
  type LeakWarning,
  LoginKey,
  type LoginNotice,
  LoginNoticeStrip,
  useLoginAutofill,
  LoginOfferStrip,
  loginsFor,
} from "./logins";
import { groupSaving, useSavedGroups, useSavedGroupsInStep } from "./savedGroups";
import { PageArea } from "./PageArea";
import { BubbleWindows } from "./PageBubble";
import { barShows, barWithKeys, focusBar } from "./panes";
import { PasskeyStrip } from "./PasskeyStrip";
import type { SidePanelKind } from "./sidePanel/kinds";
import type { ScreenshotAsk } from "./screenshot/ScreenshotEditor";
import type { BarPresence } from "./presence/bar";
import { inBubble, SitePrompt, SitePromptChip, SitePromptStatus } from "./permissions/SitePrompt";
import { frontOf, tabName, tabsHere, useDesktopBrowser, windowHere } from "./state";
import { AppTitleBar } from "./apps/AppTitleBar";
import { usePageNamer } from "./internal/InternalPage";
import { tabStep } from "./tabLayout";
import { NameWindowDialog } from "./NameWindowDialog";
import { TabStrip } from "./TabStrip";
import { Toolbar } from "./Toolbar";
import { ZoomBubble, ZoomIcon, type ZoomShown } from "./ZoomBubble";
import { OtherBrowserBubble, OtherBrowserIcon } from "./OtherBrowserBubble";
import { TabHold } from "../TabHold";
import { useCovered } from "../../lib/covered";
import { MotionProfileContext } from "../../components/ui/motionProfile";

// The desktop app's own browser, filling its own window. Nothing in it is
// there only for bots but the badge on the icon of a tab a bot is on, Wait for
// me in its address, and their pointers in the page: someone who never used a
// bot sees an ordinary browser.

const mac = onMac;

/** A ref for a new tab the window asks for (`open`): 128 random bits, as the host mints one. */
const newTabRef = () =>
  BrowserTabRef.make(
    btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replace(/=+$/, ""),
  );

/**
 * How soon after a bubble at the address's end lost the keys a press on its
 * icon is the same click: the one that closed it, which does not open it again.
 */
const CLOSED_BY_PRESS_MS = 300;

/** Asked for only when a site or proxy asks for a login over HTTP, so it is fetched then. */
const SiteSignInStrip = deferred(() =>
  import("./SiteSignInStrip").then((module) => module.SiteSignInStrip),
).Component;

/** The task manager, fetched the first time it opens. */
const TaskManager = deferred(
  () => import("./TaskManager").then((module) => module.TaskManager),
  (props) => props.open,
).Component;

// Fetched the first time a screenshot is taken: most windows never take one.
const ScreenshotEditor = deferred(
  () => import("./screenshot/ScreenshotEditor").then((m) => m.ScreenshotEditor),
  (props) => props.asked !== null,
).Component;

// Fetched the first time the side panel opens: most windows never show it.
const SidePanel = deferred(() =>
  import("./sidePanel/SidePanel").then((m) => m.SidePanel),
).Component;

// Fetched the first time a page is printed: most windows never print one.
const PrintPreview = deferred(
  () => import("./print/PrintPreview").then((m) => m.PrintPreview),
  (props) => props.tab !== null,
).Component;

const TAB_SHORTCUTS: Partial<Record<BrowserShortcut, number>> = {
  tab1: 0,
  tab2: 1,
  tab3: 2,
  tab4: 3,
  tab5: 4,
  tab6: 5,
  tab7: 6,
  tab8: 7,
};

export function DesktopBrowser({
  bridge,
  extensions,
  held = false,
  presence,
  logins,
  forms,
  onSignIns,
  onBotConversation,
  bookmarks: bookmarksClient,
  readingList,
  tabGroups: tabGroupsClient,
}: {
  readonly bridge: DesktopBrowserBridge;
  /** The browser's extensions, apart from its state: only the views that show them read them. */
  readonly extensions: DesktopExtensionsBridge;
  /** The person's bookmarks, which the server keeps. */
  readonly bookmarks: BookmarksClient;
  /** The person's saved tab groups, which the server keeps. */
  readonly tabGroups: TabGroupsClient;
  /** The reading list, which the server keeps, in the side panel. */
  readonly readingList: ReadingListClient;
  /** The page shows as its still, never as the app's view: the gallery's, which has none. */
  readonly held?: boolean | undefined;
  /** Who is on a tab, from the server: its icon's badge, the names tab search finds, Wait for me. */
  readonly presence?: BarPresence | undefined;
  /** The person's logins: the offer to save one after they sign in, and the key that fills one. */
  readonly logins?: BrowserLogins | undefined;
  /** The person's addresses and cards: the offer to save one after they send it, and the list under a field. */
  readonly forms?: BrowserForms | undefined;
  readonly onSignIns?: (() => void) | undefined;
  /** Goes to the conversation of the bot on the tab. */
  readonly onBotConversation?: ((tab: BrowserTabRef) => void) | undefined;
}) {
  const state = useDesktopBrowser(bridge);
  const addressRef = useRef<HTMLInputElement>(null);
  const [covering, setCovering] = useState<ReadonlySet<string>>(new Set());
  // Each tab's find box, as Chrome keeps one for each tab: open or not, and what it looks for.
  const [finds, setFinds] = useState<ReadonlyMap<BrowserTabRef, FindBox>>(new Map());
  // What was looked for last, in any tab: a box opened with nothing selected starts from it.
  const lastFound = useRef("");
  // The zoom's bubble, the magnifier it hangs under, and each ask for it to take the keys.
  const [zoomShown, setZoomShown] = useState<ZoomShown | null>(null);
  const [zoomAnchor, setZoomAnchor] = useState<HTMLButtonElement | null>(null);
  const [zoomFocus, setZoomFocus] = useState<number | null>(null);
  const zoomLeftAt = useRef(Number.NEGATIVE_INFINITY);
  // The bubble that offers another browser for protected video, the icon it hangs under, and each ask for it to take the keys.
  const [otherOpenOn, setOtherOpenOn] = useState<BrowserTabRef | null>(null);
  const [otherAnchor, setOtherAnchor] = useState<HTMLButtonElement | null>(null);
  const [otherFocus, setOtherFocus] = useState<number | null>(null);
  const otherLeftAt = useRef(Number.NEGATIVE_INFINITY);
  // What a site asks: the ask folded away under its icon, the icon, and each ask for its keys.
  const [folded, setFolded] = useState<string | null>(null);
  const [chipAnchor, setChipAnchor] = useState<HTMLButtonElement | null>(null);
  const [promptFocus, setPromptFocus] = useState<number | null>(null);
  // The bubbles' own windows, whose keys are the browser's too.
  const [bubbleWindows, setBubbleWindows] = useState<ReadonlySet<Window>>(new Set());
  const onBubbleWindow = useCallback((bubble: Window, here: boolean) => {
    setBubbleWindows((current) => {
      if (current.has(bubble) === here) return current;
      const next = new Set(current);
      if (here) next.add(bubble);
      else next.delete(bubble);
      return next;
    });
  }, []);
  // The downloads bubble: closed, opened by the person, or opened by itself as a download began.
  const [downloadsOpen, setDownloadsOpen] = useState<"asked" | "alone" | null>(null);
  const [clearing, setClearing] = useState(false);
  // What the side panel shows; closed, nothing.
  const [sidePanel, setSidePanel] = useState<SidePanelKind | null>(null);
  // The panel the bar's button opens: the one shown last.
  const [lastPanel, setLastPanel] = useState<SidePanelKind | null>(null);
  if (sidePanel !== null && sidePanel !== lastPanel) setLastPanel(sidePanel);
  // The page last asked to go on the reading list could not be added.
  const [readingFailed, setReadingFailed] = useState(false);
  const reading = useReadable(readingList.supported);
  // What the side panel can show here: the reading list where the server keeps one, and
  // reader mode's controls where the desktop app is there to read the article aloud and set its look.
  const panels: ReadonlyArray<SidePanelKind> = [
    ...(reading ? (["readingList"] as const) : []),
    ...(hostedBridge !== null ? (["reader"] as const) : []),
  ];
  // An extension's panel (`chrome.sidePanel`), which the app keeps for this window, shows in the
  // same place, as in Chrome: one panel at a time. One opening closes the browser's own, and the
  // browser's own opening closes it (below, once the person's pick is drawn).
  const extensionPanel = state === null ? null : (windowHere(state)?.sidePanel ?? null);
  const [extensionPanelWas, setExtensionPanelWas] = useState(extensionPanel);
  if (extensionPanel !== extensionPanelWas) {
    setExtensionPanelWas(extensionPanel);
    if (extensionPanel !== null) setSidePanel(null);
  }
  // The screenshot asked for, of the tab it is of; another tab in front, and it ends.
  const [shooting, setShooting] = useState<ScreenshotAsk | null>(null);
  // Where the tab's page lies, which the screenshot's editor and the print preview fill, and
  // the bubbles lie over.
  const [pageArea, setPageArea] = useState<HTMLElement | null>(null);
  const [tasksOpen, setTasksOpen] = useState(false);
  // The tab whose page the print preview shows; another tab in front, and it closes.
  const [printing, setPrinting] = useState<BrowserTabRef | null>(null);
  // The bookmark the star's editor is open on, and the tab it is on: another
  // tab in front, and it closes. `fresh` once the star has just kept it.
  const [starred, setStarred] = useState<{
    readonly on: BrowserTabRef;
    readonly bookmark: BookmarkLink;
    readonly fresh: boolean;
  } | null>(null);
  // The page the star is keeping now, so a second press meanwhile keeps it once.
  const starring = useRef<string | null>(null);
  const bookmarks = useBookmarks(bookmarksClient);
  const savedGroups = useSavedGroups(tabGroupsClient);
  const barShown = useBarShown();
  const [searching, setSearching] = useState(false);
  // Caret browsing's question, open since F7 was pressed on that tab's page, or in the window (`null`).
  const [caretAsked, setCaretAsked] = useState<{ readonly on: BrowserTabRef | null } | null>(null);
  const [namingWindow, setNamingWindow] = useState(false);
  /** What "Bookmark all tabs" is open on, or `null` while it is closed. */
  const [bookmarkingAll, setBookmarkingAll] = useState<{
    readonly pages: ReadonlyArray<PageToBookmark>;
    /** The tabs selected, rather than every tab. */
    readonly selectedOnly: boolean;
  } | null>(null);
  const onCover = useCallback((what: string, covers: boolean) => {
    setCovering((current) => {
      if (current.has(what) === covers) return current;
      const next = new Set(current);
      if (covers) next.add(what);
      else next.delete(what);
      return next;
    });
  }, []);
  const openDownloads = useCallback(
    (next: boolean, alone = false) => {
      setDownloadsOpen(next ? (alone ? "alone" : "asked") : null);
      onCover("downloads", next);
    },
    [onCover],
  );
  const openClearing = useCallback(
    (next: boolean) => {
      setClearing(next);
      onCover("clearData", next);
    },
    [onCover],
  );
  const coverShot = useCallback((covers: boolean) => onCover("screenshot", covers), [onCover]);
  const command = useCallback((asked: DesktopBrowserCommand) => bridge.command(asked), [bridge]);
  // The browser's own panel opened over an extension's: the extension's closes.
  useEffect(() => {
    if (sidePanel !== null && extensionPanel !== null)
      command({ _tag: "sidePanel", extension: null });
  }, [sidePanel, extensionPanel, command]);

  // The tabs of this window's strip; the tab search finds every window's of its kind.
  const tabs = state === null ? [] : tabsHere(state);
  const everyTab = state?.tabs ?? [];
  const groups = state === null ? [] : (windowHere(state)?.groups ?? []);
  /** The tabs selected with the one in front, in order. */
  const selected = state === null ? [] : (windowHere(state)?.selected ?? []);
  const collapsed = (group: string) => groups.some((each) => each.id === group && each.collapsed);
  const tab = state === null ? null : frontOf(state);
  // A new tab asked for here, until the app has it: the address bar is its meanwhile, and has the
  // keys, so what is typed right after Ctrl+T goes there as in Chrome, though the tab comes a
  // moment later. The bar is the front tab's again once the person leaves it.
  const [coming, setComing] = useState<BrowserTabRef | null>(null);
  if (coming !== null && everyTab.some((each) => each.ref === coming)) setComing(null);
  useEffect(() => {
    const field = addressRef.current;
    if (coming === null || field === null) return;
    const left = () => setComing(null);
    field.addEventListener("blur", left);
    return () => field.removeEventListener("blur", left);
  }, [coming]);
  /** Opens a new tab in front, its address taking the keys now, before the app shows it. */
  const openNewTab = () => {
    const ref = newTabRef();
    const field = addressRef.current;
    // Taken again, the field is the new tab's from the start, empty, as a field the person moves to.
    field?.blur();
    flushSync(() => setComing(ref));
    field?.focus();
    command({ _tag: "open", tab: ref });
  };
  // Reader mode turned on in the tab in front opens its controls beside it, and
  // turned off closes them, as Chrome's reading mode; another tab in front leaves them.
  const readerNow = tab === null ? null : { ref: tab.ref, on: tab.reader === "on" };
  const [readerWas, setReaderWas] = useState(readerNow);
  if (readerNow?.ref !== readerWas?.ref || readerNow?.on !== readerWas?.on) {
    setReaderWas(readerNow);
    if (readerNow !== null && readerNow.ref === readerWas?.ref && panels.includes("reader")) {
      if (readerNow.on) setSidePanel("reader");
      else if (sidePanel === "reader") setSidePanel(null);
    }
  }
  // The installed app whose window this is (decision 0175): its title bar, in place of the strip and the bar.
  const appId = state === null ? null : (windowHere(state)?.app ?? null);
  const app = appId === null ? null : (state?.apps.find((each) => each.id === appId) ?? null);
  const hold = tab === null ? null : (presence?.hold(tab.ref) ?? null);
  const named = usePageNamer();
  // Maximized or filling the screen, its tabs reach the top edge, as Chrome's do.
  const reachesTop = state !== null && windowHere(state)?.fills === true;
  // A private window marks itself with how many are open: its page sees only the private ones.
  const privateWindows =
    state !== null && windowHere(state)?.kind === "private"
      ? state.windows.filter((each) => each.kind === "private").length
      : undefined;
  const ref = tab?.ref ?? null;
  // The tabs the strip shows: a collapsed group's are behind its chip, as in Chrome.
  const shown = tabs.filter(
    (each) => each.ref === ref || each.group === null || !collapsed(each.group),
  );
  const findBox = (at: BrowserTabRef) => finds.get(at) ?? CLOSED_FIND;
  const changeFind = (at: BrowserTabRef, change: (box: FindBox) => FindBox) =>
    setFinds((all) => new Map(all).set(at, change(all.get(at) ?? CLOSED_FIND)));
  const findIn = (at: BrowserTabRef, text: string, forward: boolean) => {
    if (text !== "") command({ _tag: "find", tab: at, text, forward });
  };
  /**
   * Opens `at`'s find box, as Chrome's Ctrl+F does (`open`): on the text
   * selected in the page, or what it looked for last, or what any tab did;
   * or finds the next match or the one before, opening it first if it is
   * closed, as F3 and Ctrl+G do.
   */
  const openFind = (at: BrowserTabRef, how: "open" | "next" | "previous") => {
    const box = findBox(at);
    if (how !== "open" && box.open && box.text !== "") {
      findIn(at, box.text, how === "next");
      return;
    }
    void (how === "open" ? bridge.selection(at) : Promise.resolve("")).then((selected) => {
      const text = selected !== "" ? selected : box.text !== "" ? box.text : lastFound.current;
      changeFind(at, (was) => ({ text, open: true, asked: was.asked + 1 }));
      // Asked for again on the text it shows, it only takes the keys.
      if (text === "" || (how === "open" && box.open && text === box.text)) return;
      lastFound.current = text;
      findIn(at, text, how !== "previous");
    });
  };
  const typeFind = (at: BrowserTabRef, text: string) => {
    changeFind(at, (was) => ({ ...was, text }));
    if (text === "") {
      command({ _tag: "stopFinding", tab: at, closed: false });
      return;
    }
    lastFound.current = text;
    findIn(at, text, true);
  };
  const closeFind = (at: BrowserTabRef) => {
    changeFind(at, (was) => ({ ...was, open: false }));
    command({ _tag: "stopFinding", tab: at, closed: true });
  };
  /** Zooms `at`'s page and shows the zoom's bubble a moment, as a key or the wheel does. */
  const zoomBy = (at: BrowserTabRef, to: "in" | "out" | "reset") => {
    command({ _tag: "zoom", tab: at, to });
    setZoomShown((was) => ({
      tab: at,
      kept: was?.tab === at && was.kept,
      times: (was?.times ?? 0) + 1,
    }));
  };
  const closeZoom = useCallback(() => {
    zoomLeftAt.current = performance.now();
    setZoomShown(null);
  }, []);
  /** The magnifier pressed: its bubble opens until the person clicks elsewhere, or closes. */
  const pressZoom = (keys: boolean) => {
    if (ref === null) return;
    const kept = zoomShown?.tab === ref && zoomShown.kept;
    if (!keys && (kept || performance.now() - zoomLeftAt.current < CLOSED_BY_PRESS_MS)) {
      setZoomShown(null);
      return;
    }
    setZoomShown((was) => ({ tab: ref, kept: true, times: (was?.times ?? 0) + 1 }));
    setZoomFocus((was) => (was ?? 0) + 1);
  };
  const zoomOpen = zoomShown !== null && zoomShown.tab === ref;
  const closeOther = useCallback(() => {
    otherLeftAt.current = performance.now();
    setOtherOpenOn(null);
  }, []);
  /** The icon pressed: its bubble opens until the person clicks elsewhere, or closes. */
  const pressOther = (keys: boolean) => {
    if (ref === null) return;
    if (
      !keys &&
      (otherOpenOn === ref || performance.now() - otherLeftAt.current < CLOSED_BY_PRESS_MS)
    ) {
      setOtherOpenOn(null);
      return;
    }
    setOtherOpenOn(ref);
    setOtherFocus((was) => (was ?? 0) + 1);
  };
  // What the site in front asks: a link for another app in a dialog over the page, anything else
  // in a bubble, unless folded away, or under the site's info while that is open.
  const asking = tab?.asking ?? null;
  const bubbled = asking !== null && inBubble(asking) ? asking : null;
  const appAsked = asking !== null && bubbled === null;
  // The tab whose page asks something in a dialog, which covers it until it has left.
  const [dialogOn, setDialogOn] = useState<BrowserTabRef | null>(null);
  const asksOn = tab !== null && (tab.dialog !== null || dialogOn === tab.ref) ? tab.ref : null;
  if (dialogOn !== asksOn) setDialogOn(asksOn);
  const pageAsks = asksOn !== null;
  const promptOpen = bubbled !== null && folded !== bubbled.id && !covering.has("siteInfo");
  const pressChip = (keys: boolean) => {
    if (bubbled === null) return;
    // From the keyboard it opens with the keys in it, which reach it no other way.
    if (keys) {
      setFolded(null);
      setPromptFocus((was) => (was ?? 0) + 1);
      return;
    }
    setFolded(promptOpen ? bubbled.id : null);
  };
  // What fills the screen: a window the person put there hides its tabs and toolbar on Windows
  // and Linux, as Chrome's does; a Mac's keeps them, as Chrome's toolbar in full screen.
  const fullScreen = state === null ? "no" : (windowHere(state)?.fullScreen ?? "no");
  const bare = fullScreen === "window" && !mac;
  if (shooting !== null && shooting.tab !== ref) setShooting(null);
  const shot = shooting !== null && shooting.tab === ref ? shooting : null;
  /** A screenshot of `on`'s page: a page, in front, not a new tab's empty one, and one at a time. */
  const shoot = (on: DesktopBrowserTab | null) => {
    if (on === null || on.ref !== ref || on.url === "" || shot !== null) return;
    setShooting({ tab: on.ref, at: Date.now() });
  };
  const printed = ref !== null && printing === ref ? ref : null;
  /** Opens the print preview of `on`'s page: a page, in front, not a new tab's empty one. */
  const print = (on: DesktopBrowserTab | null) => {
    if (on !== null && on.ref === ref && on.url !== "") setPrinting(on.ref);
  };
  // An extension from the store waiting for the person's yes, asked over the page.
  const extensionsNow = useDesktopExtensions(extensions);
  const review = extensionsNow?.review ?? null;
  // The extensions' panels that may show on the tab in front, for the side panel's picker.
  const extensionPanels = (state === null ? [] : (windowHere(state)?.panels ?? [])).flatMap(
    (id) => extensionsNow?.extensions.find((each) => each.id === id) ?? [],
  );
  const newTab = tab === null || (tab.url === "" && tab.internal === null);
  useSavedGroupsInStep(groups, tabs, savedGroups);

  /** Keeps `keep`'s page on the bar if it is not kept yet, and opens the star's editor on it. */
  const star = (keep: DesktopBrowserTab | null) => {
    if (bookmarks === null || keep === null || !canBookmark(keep.url)) return;
    const kept = bookmarkFor(bookmarks.library, keep.url);
    const on = keep.ref;
    if (kept !== null) return setStarred({ on, bookmark: kept, fresh: false });
    if (starring.current === keep.url) return;
    starring.current = keep.url;
    const page = { _tag: "link", title: bookmarkTitle(keep.title), url: keep.url } as const;
    void bookmarks.client.add(BOOKMARKS_BAR, page).then((added) => {
      starring.current = null;
      if (added._tag === "done" && added.value._tag === "link") {
        setStarred({ on, bookmark: added.value, fresh: true });
      }
    });
  };
  /**
   * Opens "Bookmark all tabs" on the window's pages, when there are any to
   * bookmark: for `on`, a tab among several selected, on theirs alone.
   */
  const bookmarkAll = (on: BrowserTabRef | null) => {
    const selectedOnly = on !== null && selected.length > 1 && selected.includes(on);
    const pages = pagesToBookmark(
      selectedOnly ? tabs.filter((each) => selected.includes(each.ref)) : tabs,
    );
    if (bookmarks === null || pages.length === 0) return;
    setBookmarkingAll({ pages, selectedOnly });
    onCover("bookmarkAllTabs", true);
  };
  // Another tab in front closes the editor: coming back does not open it again.
  const [starTab, setStarTab] = useState(ref);
  if (starTab !== ref) {
    setStarTab(ref);
    setStarred(null);
  }
  const editingStar = starred !== null && starred.on === ref ? starred : null;
  // The bubbles are drawn in this page while something of it lies over the tab, which shows as a
  // still, so they stay under that menu or dialog; otherwise each lies over the live page.
  // A sign-in with a password found in a data breach, warned about once per offer.
  const [leak, setLeak] = useState<LeakWarning | null>(null);
  const warned = useRef(new Set<string>());
  const onLeak = (warning: LeakWarning) => {
    if (warned.current.has(warning.offer)) return;
    warned.current.add(warning.offer);
    setLeak(warning);
  };
  const underDialog = useCovered(pageArea);
  const overPage =
    covering.size > 0 ||
    editingStar !== null ||
    review !== null ||
    printed !== null ||
    appAsked ||
    pageAsks ||
    leak !== null;
  const bubblesInPage = overPage || underDialog;
  /** Adds `on`'s page to the reading list, and shows the list. */
  const readLater = (on: DesktopBrowserTab | null) => {
    if (on === null || !canBookmark(on.url)) return;
    setSidePanel("readingList");
    setReadingFailed(false);
    void readingList
      .add(on.url, bookmarkTitle(on.title))
      .then((result) => setReadingFailed(result._tag === "failed"));
  };
  // Something of the window lies over the pages, the tab's and its side panel's: they step aside.
  const pageCovered = held || overPage;
  const openPage = (page: "bookmarks" | "history" | "downloads") =>
    command({ _tag: "openPage", page });
  /** Opens a bookmark here, or in a new tab. */
  const openUrl = (url: string, inNewTab: boolean) => {
    if (inNewTab || ref === null) command({ _tag: "open", input: url });
    else command({ _tag: "go", tab: ref, input: url });
  };
  /** The saved group `saved` where it is open, in whichever window, if it is. */
  const openFrom = (saved: SavedTabGroup) => {
    for (const each of state?.windows ?? []) {
      const group = each.groups.find((open) => open.saved === saved.id);
      if (group !== undefined) return { window: each, group };
    }
    return null;
  };
  const barSaved: BarSavedGroups | null =
    savedGroups === null
      ? null
      : {
          groups: savedGroups.groups,
          isOpen: (saved) => openFrom(saved) !== null,
          onOpen: (saved, newWindow) => {
            const open = openFrom(saved);
            if (open === null) {
              return command({
                _tag: "openSavedGroup",
                saved: saved.id,
                title: saved.title,
                color: saved.color,
                urls: saved.tabs.map((each) => each.url),
                newWindow,
              });
            }
            const { window: where, group } = open;
            if (newWindow) return command({ _tag: "moveGroup", group: group.id, to: null });
            // Open already: it comes forward where it is, open, at the tab of it last in front.
            const members = (state?.tabs ?? []).filter((each) => each.group === group.id);
            const to =
              members.find((each) => each.ref === where.front) ??
              where.tabs.flatMap((ref) => members.filter((each) => each.ref === ref))[0];
            if (group.collapsed) command({ _tag: "editGroup", group: group.id, collapsed: false });
            if (to !== undefined) command({ _tag: "show", tab: to.ref });
          },
          onDelete: (saved) => {
            const open = openFrom(saved);
            void savedGroups.client.remove(saved.id).then((removed) => {
              // The group stays open, no longer saved.
              if (removed._tag === "done" && open !== null) {
                command({ _tag: "linkGroup", group: open.group.id, saved: null });
              }
            });
          },
        };
  // An empty bar would only take room: it shows once there is a bookmark on it, among the
  // others, or a saved group.
  const bar =
    bookmarks !== null &&
    (newTab || barShown) &&
    (childrenOf(bookmarks.library, BOOKMARKS_BAR).length > 0 ||
      childrenOf(bookmarks.library, OTHER_BOOKMARKS).length > 0 ||
      (savedGroups?.groups.length ?? 0) > 0);
  // A line about a login on the page in front, until the tab moves on.
  const [loginNotice, setLoginNotice] = useState<LoginNotice | null>(null);
  const notice =
    tab !== null && loginNotice?.tab === tab.ref && loginNotice.url === tab.url
      ? loginNotice.text
      : null;
  // A line about an address or card on the page in front, until the tab moves on.
  const [formNotice, setFormNotice] = useState<FormNotice | null>(null);
  const shownFormNotice =
    tab !== null && formNotice?.tab === tab.ref && formNotice.url === tab.url ? formNotice : null;
  useAutofill({ bridge, forms, tabs, command, onNotice: setFormNotice });
  useLoginAutofill({ bridge, logins, tabs, command, onNotice: setLoginNotice });
  useOverlayLook(command);
  const formOffer = tab === null || forms === undefined ? null : offerOf(tab, forms);
  const fitting = tab === null || logins === undefined ? [] : loginsFor(logins, tab);

  /**
   * The keys leave the window's own controls for `ref`'s page: the tab's, or
   * one of the app's pages this window draws in its place.
   */
  const leaveForPage = (ref: BrowserTabRef) => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    const page = tabs.find((each) => each.ref === ref);
    if (page !== undefined && page.internal === null) command({ _tag: "focusPage", tab: page.ref });
  };
  const leaveBar = () => {
    if (ref !== null) leaveForPage(ref);
  };

  /**
   * Acts on `pressed`, pressed on `on`'s page, or in this window's own page
   * (`null`), which is about the tab in front. A key a tab's page left is
   * that tab's, though another came in front as the page had it.
   */
  const shortcut = useEffectEvent((pressed: BrowserShortcut, on: BrowserTabRef | null) => {
    const target = on === null ? tab : (tabs.find((each) => each.ref === on) ?? null);
    /** The keys back to the page they were pressed on, which the window took for the shortcut. */
    const backTo = (page: BrowserTabRef | null) => {
      if (page !== null) command({ _tag: "focusPage", tab: page });
    };
    const index = TAB_SHORTCUTS[pressed];
    if (index !== undefined || pressed === "lastTab") {
      const to = pressed === "lastTab" ? shown.at(-1) : shown[index ?? 0];
      if (to !== undefined) command({ _tag: "show", tab: to.ref });
      return;
    }
    switch (pressed) {
      case "newTab":
        return openNewTab();
      case "newPrivateWindow":
        return command({ _tag: "newWindow", kind: "private" });
      case "newWindow":
        return command({ _tag: "newWindow", kind: "shared" });
      case "closeWindow":
        return command({ _tag: "closeWindow" });
      case "reopenTab":
        return command({ _tag: "reopen" });
      case "nextTab":
      case "previousTab": {
        // The tab it was pressed on closed meanwhile: from nowhere, it goes nowhere.
        if (shown.length === 0 || target === null) return;
        const step = pressed === "nextTab" ? 1 : -1;
        const from = shown.findIndex((each) => each.ref === target.ref);
        const to = shown[(from + step + shown.length) % shown.length];
        if (to !== undefined) command({ _tag: "show", tab: to.ref });
        return;
      }
      case "address":
        addressRef.current?.focus();
        addressRef.current?.select();
        return;
      case "downloads":
        return openPage("downloads");
      case "clearData":
        return openClearing(true);
      case "taskManager":
        return setTasksOpen(true);
      case "screenshot":
        return shoot(target);
      case "history":
        return openPage("history");
      case "bookmarks":
        return bookmarks === null ? undefined : openPage("bookmarks");
      case "bookmarksBar":
        return toggleBarShown();
      case "bookmark":
        return star(target);
      case "bookmarkAllTabs":
        return bookmarkAll(target?.ref ?? null);
      case "searchTabs":
        setSearching(true);
        onCover("search", true);
        return;
      case "focusToolbar":
        if (!focusBar("toolbar")) backTo(on);
        return;
      case "focusBookmarksBar":
        // Only while the bar shows, as in Chrome.
        if (!focusBar("bookmarks")) backTo(on);
        return;
      case "nextPane":
      case "previousPane": {
        const order: ReadonlyArray<"address" | "bookmarks" | "page"> = barShows("bookmarks")
          ? ["address", "bookmarks", "page"]
          : ["address", "page"];
        const inBar = barWithKeys();
        const now = on !== null ? "page" : inBar === "toolbar" ? "address" : (inBar ?? "page");
        const step = pressed === "nextPane" ? 1 : order.length - 1;
        const to = order[(order.indexOf(now) + step) % order.length];
        if (to === "address") {
          addressRef.current?.focus();
          addressRef.current?.select();
        } else if (to === "bookmarks") focusBar("bookmarks");
        else if (target !== null) leaveForPage(target.ref);
        return;
      }
      case "caretBrowsing": {
        const caret = state?.caret ?? { on: false, ask: true };
        if (caret.on || !caret.ask) {
          command({ _tag: "caret", on: !caret.on, ask: caret.ask });
          backTo(on);
          return;
        }
        setCaretAsked({ on });
        onCover("caret", true);
        return;
      }
      default:
        break;
    }
    if (target === null) return;
    const at = target.ref;
    switch (pressed) {
      case "closeTab": {
        // The tabs selected with it close with it, as in Chrome. A pinned tab is kept from a
        // stray key: its menu closes it.
        const closing = (selected.length > 1 && selected.includes(at) ? selected : [at]).filter(
          (each) => tabs.find((open) => open.ref === each)?.pinned === false,
        );
        if (closing.length > 0) command({ _tag: "closeTabs", tabs: closing });
        return;
      }
      case "moveTabEarlier":
      case "moveTabLater": {
        const step = tabStep(tabs, at, pressed === "moveTabEarlier" ? -1 : 1, collapsed);
        if (step === null) return;
        return command({ _tag: "move", tab: at, index: step.index, group: step.group });
      }
      case "back":
        return command({ _tag: "back", tab: at });
      case "forward":
        return command({ _tag: "forward", tab: at });
      case "home":
        return command({ _tag: "home", tab: at });
      case "reload":
        return command({ _tag: "reload", tab: at });
      case "reloadSkippingCache":
        return command({ _tag: "reload", tab: at, skipCache: true });
      case "stop":
        return command({ _tag: "stop", tab: at });
      case "find":
        return openFind(at, "open");
      case "findNext":
        return openFind(at, "next");
      case "findPrevious":
        return openFind(at, "previous");
      case "zoomIn":
        return zoomBy(at, "in");
      case "zoomOut":
        return zoomBy(at, "out");
      case "zoomReset":
        return zoomBy(at, "reset");
      case "savePage":
        return command({ _tag: "savePage", tab: at });
      case "viewSource":
        return command({ _tag: "viewSource", tab: at });
      case "print":
        return print(target);
      case "systemPrint":
        return command({ _tag: "systemPrint", tab: at });
      case "devTools":
        return command({ _tag: "devTools", tab: at });
      case "fullscreen":
        return command({ _tag: "fullscreen" });
      case "botConversation":
        return onBotConversation?.(at);
      default:
        return;
    }
  });
  // A download the person began from a tab of this window, or from nowhere while this window is
  // the one they use, opens the bubble here by itself, as Chrome's does; one this window's page
  // first heard of as it opened does not.
  const known = useRef<ReadonlySet<string> | null>(null);
  const downloadsNow = state?.downloads ?? null;
  useEffect(() => {
    if (state === null || downloadsNow === null) return;
    const before = known.current;
    known.current = new Set(downloadsNow.map((download) => download.id));
    if (before === null || downloadsOpen !== null) return;
    const mineHere = tabsHere(state).map((each) => each.ref);
    const focused = windowHere(state)?.focused === true;
    const began = downloadsNow.some(
      (download) =>
        !before.has(download.id) &&
        download.by === "person" &&
        (download.tab === null ? focused : mineHere.includes(download.tab)),
    );
    if (began) openDownloads(true, true);
  }, [state, downloadsNow, downloadsOpen, openDownloads]);

  // Pressed while the page had the keys, or in the browser's own controls.
  useEffect(
    () => bridge.onShortcut(({ shortcut: pressed, tab: on }) => shortcut(pressed, on)),
    [bridge],
  );
  // In the window's page, or in one of its bubbles' windows over the tab.
  useEffect(() => {
    const pressed = (event: KeyboardEvent) => {
      // The window is all browser: its keys are the browser's wherever the focus is.
      const found = browserShortcutOf(
        {
          key: event.key,
          code: event.code,
          ctrl: event.ctrlKey,
          meta: event.metaKey,
          shift: event.shiftKey,
          alt: event.altKey,
        },
        { mac, loading: false },
      );
      if (found === null || event.isComposing) return;
      event.preventDefault();
      shortcut(found, null);
    };
    const targets = [window, ...bubbleWindows];
    for (const target of targets) target.addEventListener("keydown", pressed);
    return () => {
      for (const target of targets) target.removeEventListener("keydown", pressed);
    };
  }, [bubbleWindows]);

  return (
    // The browser's chrome moves as Chrome's, the shared menus and buttons in it too (decision 0172).
    <MotionProfileContext value="browser">
      <BubbleWindows value={onBubbleWindow}>
        <div className="flex h-full min-h-0 w-full flex-col bg-sidebar">
          {bare ? null : app !== null ? (
            <AppTitleBar
              app={app}
              tab={tab}
              title={tab === null ? app.name : tabName(tab, named)}
              mac={mac}
              command={command}
              onFind={() => {
                if (ref !== null) openFind(ref, "open");
              }}
              onPrint={() => print(tab)}
              onCover={onCover}
            />
          ) : (
            /* The top row, which the window's controls share: on Windows, in a restored window, the
               band the system resizes the window from lies above the strip. */
            <div
              className="window-row flex items-end window-px-0"
              style={{ height: browserStripRow({ windows: onWindows, fills: reachesTop }) }}
            >
              <div className="min-w-0 flex-1">
                <TabStrip
                  bridge={bridge}
                  tabs={tabs}
                  everyTab={everyTab}
                  front={ref}
                  selected={selected}
                  here={state?.here ?? null}
                  reachesTop={reachesTop}
                  groups={groups}
                  presence={presence}
                  command={command}
                  onCover={onCover}
                  searching={searching}
                  onSearching={setSearching}
                  closed={state?.closed ?? []}
                  onNewTab={openNewTab}
                  saving={(group) => groupSaving(group, tabs, savedGroups, command)}
                />
              </div>
            </div>
          )}
          <div className="flex min-h-0 flex-1 flex-col bg-background">
            {!bare && app === null && (
              <Toolbar
                bridge={bridge}
                extensions={extensions}
                tab={tab}
                coming={coming}
                addressBar={state?.addressBar ?? null}
                bookmarks={bookmarks?.library ?? null}
                tabs={state?.tabs ?? []}
                downloads={state?.downloads ?? []}
                apps={state?.apps ?? []}
                downloadsUnseen={state?.downloadsUnseen ?? false}
                closed={state?.closed ?? []}
                homeButton={state?.homeButton ?? false}
                mac={mac}
                addressRef={addressRef}
                address={
                  tab === null || logins === undefined || fitting.length === 0 ? undefined : (
                    <LoginKey
                      tab={tab}
                      logins={logins}
                      fitting={fitting}
                      onNotice={setLoginNotice}
                      onOpen={(open) => onCover("logins", open)}
                    />
                  )
                }
                onCover={onCover}
                downloadsOpen={downloadsOpen !== null}
                downloadsAlone={downloadsOpen === "alone"}
                onDownloads={openDownloads}
                onDownloadsPage={() => openPage("downloads")}
                onScreenshot={() => shoot(tab)}
                onPrint={() => print(tab)}
                star={
                  bookmarks !== null && tab !== null ? (
                    <BookmarkStar
                      key={tab.ref}
                      bookmarks={bookmarks}
                      tab={tab}
                      editing={editingStar?.bookmark ?? null}
                      fresh={editingStar?.fresh ?? false}
                      onStar={() => star(tab)}
                      onDone={() => setStarred(null)}
                      mac={mac}
                    />
                  ) : undefined
                }
                library={
                  bookmarks === null
                    ? null
                    : {
                        onStar: () => star(tab),
                        canStar: tab !== null && canBookmark(tab.url),
                        onAllTabs:
                          pagesToBookmark(tabs).length === 0 ? null : () => bookmarkAll(null),
                        barShown,
                        onBar: toggleBarShown,
                        onManager: () => openPage("bookmarks"),
                      }
                }
                zoom={
                  tab === null || (tab.zoom === 100 && !zoomOpen) ? undefined : (
                    <ZoomIcon
                      tab={tab}
                      open={zoomOpen}
                      anchor={setZoomAnchor}
                      onPress={pressZoom}
                    />
                  )
                }
                hold={
                  hold === null ? undefined : (
                    <TabHold
                      inAddress
                      line={hold.line}
                      onWait={hold.onWait}
                      onGiveBack={hold.onGiveBack}
                    />
                  )
                }
                otherBrowser={
                  tab === null || tab.otherBrowser === null ? undefined : (
                    <OtherBrowserIcon
                      open={otherOpenOn === tab.ref}
                      anchor={setOtherAnchor}
                      onPress={pressOther}
                    />
                  )
                }
                chip={
                  bubbled === null ? undefined : (
                    <SitePromptChip
                      prompt={bubbled}
                      open={promptOpen}
                      anchor={setChipAnchor}
                      onPress={pressChip}
                    />
                  )
                }
                readingList={
                  reading
                    ? {
                        canAdd: tab !== null && canBookmark(tab.url),
                        onAdd: () => readLater(tab),
                        onShow: () => setSidePanel("readingList"),
                      }
                    : null
                }
                sidePanel={
                  panels.length === 0 && extensionPanel === null
                    ? null
                    : {
                        open: sidePanel !== null || extensionPanel !== null,
                        onToggle: () => {
                          if (extensionPanel !== null)
                            command({ _tag: "sidePanel", extension: null });
                          setSidePanel(
                            sidePanel !== null || extensionPanel !== null
                              ? null
                              : lastPanel !== null && panels.includes(lastPanel)
                                ? lastPanel
                                : (panels[0] ?? null),
                          );
                        },
                      }
                }
                onHistory={() => openPage("history")}
                onTaskManager={() => setTasksOpen(true)}
                onFind={() => {
                  if (ref !== null) openFind(ref, "open");
                }}
                onSignIns={onSignIns}
                onNameWindow={() => {
                  setNamingWindow(true);
                  onCover("nameWindow", true);
                }}
                onLeave={leaveBar}
                privateWindows={privateWindows}
                command={command}
              />
            )}
            {!bare && app === null && bar && bookmarks !== null && (
              <BookmarksBar
                bookmarks={bookmarks}
                saved={barSaved}
                onOpen={openUrl}
                onCover={onCover}
                onLeave={leaveBar}
              />
            )}
            <div className="flex min-h-0 flex-1">
              <PageArea
                bridge={bridge}
                extensions={extensions}
                tab={tab}
                covered={pageCovered}
                strip={
                  tab !== null && (
                    <>
                      <SitePromptStatus prompt={tab.asking} />
                      {tab.passkey !== null && (
                        <PasskeyStrip tab={tab} passkey={tab.passkey} command={command} />
                      )}
                      {tab.signIn !== null && (
                        <SiteSignInStrip
                          // Each sign-in its own: what was typed for one never goes to the next.
                          key={tab.signIn.id}
                          tab={tab}
                          signIn={tab.signIn}
                          logins={logins}
                          command={command}
                        />
                      )}
                      {logins !== undefined && tab.loginOffer !== null ? (
                        <LoginOfferStrip
                          // Each offer its own: a save under way stays with the offer it was for.
                          key={tab.loginOffer.id}
                          tab={tab}
                          logins={logins}
                          command={command}
                          onNotice={setLoginNotice}
                          onLeak={onLeak}
                        />
                      ) : forms !== undefined && formOffer !== null ? (
                        <FormOfferStrip
                          key={formOffer.offer.id}
                          tab={tab}
                          kind={formOffer.kind}
                          offer={formOffer.offer}
                          forms={forms}
                          command={command}
                          onNotice={setFormNotice}
                        />
                      ) : notice !== null ? (
                        <LoginNoticeStrip text={notice} onClose={() => setLoginNotice(null)} />
                      ) : (
                        shownFormNotice !== null && (
                          <FormNoticeStrip
                            kind={shownFormNotice.kind}
                            text={shownFormNotice.text}
                            onClose={() => setFormNotice(null)}
                          />
                        )
                      )}
                    </>
                  )
                }
                command={command}
                bookmarks={bookmarks}
                onSignIns={onSignIns}
                onArea={setPageArea}
                devToolsSize={state?.devTools ?? null}
              />
              {sidePanel !== null && panels.includes(sidePanel) ? (
                <SidePanel
                  panel={sidePanel}
                  panels={panels}
                  extensionPanels={extensionPanels}
                  onExtensionPanel={(id) => {
                    setSidePanel(null);
                    command({ _tag: "sidePanel", extension: id });
                  }}
                  tab={tab}
                  readingList={readingList}
                  addFailed={readingFailed}
                  onAdd={() => readLater(tab)}
                  onOpen={openUrl}
                  onPanel={setSidePanel}
                  onClose={() => setSidePanel(null)}
                  command={command}
                />
              ) : (
                <ExtensionSidePanel
                  extensions={extensions}
                  window={state === null ? null : (windowHere(state) ?? null)}
                  covered={pageCovered}
                  builtIn={panels}
                  onBuiltIn={setSidePanel}
                  command={command}
                  onCover={onCover}
                />
              )}
            </div>
            {pageArea !== null && (
              <ScreenshotEditor
                asked={shot}
                container={pageArea}
                onCover={coverShot}
                onClose={() => setShooting(null)}
              />
            )}
            {pageArea !== null && (
              <PrintPreview
                tab={printed}
                container={pageArea}
                onClose={() => setPrinting(null)}
                command={command}
                mac={mac}
              />
            )}
          </div>
          {tab !== null && (
            <FindBar
              // Each tab its own box, as in Chrome.
              key={tab.ref}
              bridge={bridge}
              tab={tab.ref}
              box={findBox(tab.ref)}
              area={pageArea}
              inPage={bubblesInPage}
              onText={(text) => typeFind(tab.ref, text)}
              onStep={(forward) => findIn(tab.ref, findBox(tab.ref).text, forward)}
              onClose={() => closeFind(tab.ref)}
            />
          )}
          <ZoomBubble
            bridge={bridge}
            tab={tab}
            shown={zoomShown}
            anchor={zoomAnchor}
            area={pageArea}
            inPage={bubblesInPage}
            focus={zoomFocus}
            command={command}
            onClose={closeZoom}
          />
          <OtherBrowserBubble
            bridge={bridge}
            tab={tab}
            openOn={otherOpenOn}
            anchor={otherAnchor}
            inPage={bubblesInPage}
            focus={otherFocus}
            command={command}
            onClose={closeOther}
          />
          {tab !== null && asking !== null && (
            <SitePrompt
              key={asking.id}
              bridge={bridge}
              tab={tab}
              prompt={asking}
              command={command}
              open={promptOpen}
              anchor={chipAnchor}
              area={pageArea}
              inPage={bubblesInPage}
              focus={promptFocus}
            />
          )}
          {tab !== null && pageArea !== null && (
            <PageDialog
              // Another tab in front takes its own with it at once. The find bar beside it has the tab's key.
              key={`dialog:${tab.ref}`}
              dialog={tab.dialog}
              container={pageArea}
              onAnswer={(accept) => {
                if (tab.dialog === null) return;
                command({ _tag: "answerDialog", tab: tab.ref, dialog: tab.dialog.id, accept });
              }}
              onKeysLeft={() => leaveForPage(tab.ref)}
              onGone={() => setDialogOn(null)}
            />
          )}
          <FullScreenNotice
            bridge={bridge}
            fullScreen={fullScreen}
            mac={mac}
            inPage={bubblesInPage}
          />
          <DrawnMenu bridge={bridge} tabs={tabs} command={command} onCover={onCover} />
          <ClearDataDialog
            open={clearing}
            onClose={() => openClearing(false)}
            command={command}
            onSignIns={onSignIns}
          />
          <ExtensionReviewDialog review={review} command={command} />
          <LeakDialog warning={leak} onClose={() => setLeak(null)} command={command} />
          <TaskManager bridge={bridge} open={tasksOpen} onOpen={setTasksOpen} command={command} />
          <CaretDialog
            open={caretAsked !== null}
            onAnswer={(answer) => {
              const from = caretAsked?.on ?? null;
              setCaretAsked(null);
              onCover("caret", false);
              if (answer !== null) command({ _tag: "caret", on: true, ask: answer.ask });
              if (from !== null) leaveForPage(from);
            }}
          />
          <NameWindowDialog
            name={namingWindow && state !== null ? (windowHere(state)?.name ?? "") : null}
            onClose={() => {
              setNamingWindow(false);
              onCover("nameWindow", false);
            }}
            command={command}
          />
          {bookmarks !== null && (
            <BookmarkAllTabsDialog
              bookmarks={bookmarks}
              pages={bookmarkingAll?.pages ?? null}
              selectedOnly={bookmarkingAll?.selectedOnly ?? false}
              onClose={() => {
                setBookmarkingAll(null);
                onCover("bookmarkAllTabs", false);
              }}
            />
          )}
        </div>
      </BubbleWindows>
    </MotionProfileContext>
  );
}
