// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserTabRef } from "@j3-bots/contracts";
import type {
  OverlayLook,
  BrowserAppId,
  BrowserInternalPage,
  BrowserWindowId,
  BrowserWindowKind,
  DesktopBrowserCommand,
  FieldEdit,
  SearchEngineDraft,
  SearchEngineId,
  DevToolsDock,
  DevToolsSize,
  DesktopTabGroup,
  TabGroupId,
  TabSelection,
} from "@j3-bots/desktop-bridge";
import * as Effect from "effect/Effect";
import type { WebContents } from "electron";
import type { DownloadCommand } from "./downloads.ts";
import { type GivenAddress, typedAddress } from "./address.ts";
import { siteOfVisit } from "./history.ts";
import type { HistoryStore } from "./historyStore.ts";
import type { PageCertificates } from "./certificates.ts";
import type { BrowserExtensions } from "./extensions.ts";
import { type DesktopBrowser, entryBeside, type SleepingTab, type WakesTo } from "./host.ts";
import type { DesktopTab } from "./tab.ts";
import type { PagePermissions } from "./pagePermissions.ts";
import { mediaAction, mediaSeek } from "./media.ts";
import { pageMayGo } from "./policy.ts";
import type { SessionWindow } from "./sessionStore.ts";
import type { Closed, ClosedTab, Strip } from "./strip.ts";
import { historyOf, type TabHistory } from "./tabHistory.ts";

// What the person asks of the browser: from its windows' toolbars, menus, tab
// strips and shortcuts, and from the main window's page.

/** The window a command came from: the main window's page, or that of one of the browser's windows. */
export type Sender = "main" | BrowserWindowId;

/** The app's pages a private window opens in itself, as Chrome opens these in Incognito. */
const PRIVATE_PAGES: ReadonlySet<BrowserInternalPage> = new Set(["downloads", "bookmarks"]);

/** The zoom steps a browser takes, in percent. */
const ZOOM_STEPS = [25, 33, 50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400, 500];

/** The zoom step after `current` in the direction asked, or 100. */
const zoomTo = (current: number, to: "in" | "out" | "reset") => {
  if (to === "reset") return 100;
  const steps = to === "in" ? ZOOM_STEPS : ZOOM_STEPS.toReversed();
  return steps.find((step) => (to === "in" ? step > current : step < current)) ?? current;
};

/** Zooms the page a step in or out, or back to 100%. */
export const zoomPage = (contents: WebContents, to: "in" | "out" | "reset") => {
  // The zoom holds for the page's whole site, as Chromium keeps it per host.
  const current = Math.round(contents.getZoomFactor() * 100);
  contents.setZoomFactor(zoomTo(current, to) / 100);
};

/** The kind of window `tab` goes in: the private ones, for a tab of the private partition. */
export const kindOfTab = (tab: DesktopTab): BrowserWindowKind =>
  tab.private ? "private" : "shared";

/** The address of the page `step` from `contents`' own in its history. */
const entryAt = ({ navigationHistory }: WebContents, step: number) =>
  navigationHistory.getEntryAtIndex(navigationHistory.getActiveIndex() + step).url;

/** Whether `contents` is on its blank page: a new tab, or one of the app's own pages. */
const blankPage = (contents: WebContents) => {
  const url = contents.getURL();
  return url === "" || url === "about:blank";
};

/**
 * Carries out the person's commands on `browser`, each from the window it
 * came from; and opens a first tab, as the browser's window opens with none.
 */
export const makeCommand = (options: {
  readonly browser: DesktopBrowser;
  readonly permissions: PagePermissions;
  readonly certificates: Pick<PageCertificates, "proceed" | "warnAgain">;
  readonly strip: Strip;
  /** Carries out a command on the downloads, from `from`'s window. */
  readonly downloads: (asked: DownloadCommand, from: Sender) => void;
  /** Opens the pop-up `popup` that `tab`'s page was not let open, in front, beside it. */
  readonly openPopup: (tab: DesktopTab, popup: string) => void;
  /** Forgets the downloads that ended and began since `since` (`null`: all of them). */
  readonly forgetDownloads: (since: number | null) => void;
  readonly history: HistoryStore;
  /** The address the default engine searches at, `%s` for the words: what words typed go to. */
  readonly searchEngine: () => string;
  /**
   * Changes the address bar's engines: the default, one the person adds or
   * changes, one they remove; and whether what is typed goes to the engine for its suggestions.
   */
  readonly searchEngines: {
    readonly setDefault: (engine: SearchEngineId) => void;
    readonly save: (draft: SearchEngineDraft) => void;
    readonly remove: (engine: SearchEngineId) => void;
    readonly suggest: (on: boolean) => void;
  };
  /** Shows the whole address in the address bar while no one types, or no longer. */
  readonly fullUrls: (on: boolean) => void;
  /** The text the clipboard holds, as the address bar takes it pasted (`pastedText`): "" for none. */
  readonly clipboardText: () => Promise<string>;
  /** Edits the field focused in the page of `from`'s window. */
  readonly editField: (from: Sender, edit: FieldEdit) => void;
  /** Empties the shared tabs' cache: the pages' files kept to load them faster. */
  readonly clearCache: () => Promise<void>;
  /** Puts the tab in front of its window, which opens for it or comes forward. */
  readonly show: (ref: BrowserTabRef) => void;
  /** Selects `ref` in its window's strip as a click does, and puts the tab in front there. */
  readonly select: (ref: BrowserTabRef, how: TabSelection) => void;
  /** Opens a window of an earlier launch again, in front, its tabs under their refs. */
  readonly reopenEarlier: (kept: SessionWindow) => void;
  /** Closes a tab whose page crashed, which has no page to close. */
  readonly closeCrashed: (ref: BrowserTabRef) => void;
  /** Opens a crashed tab's page again, in a page of its own, at `to` when the person typed one. */
  readonly revive: (ref: BrowserTabRef, to: GivenAddress | null) => void;
  /** The window a tab the main window's page asks for goes to: the shared one used last, or a new one. */
  readonly personWindow: () => BrowserWindowId;
  /** Opens the editor of the group `group`, new, in its window. */
  readonly editGroup: (group: TabGroupId) => void;
  /** Opens the tab's own menu in its window, `at` there. */
  readonly tabMenu: (ref: BrowserTabRef, at: { readonly x: number; readonly y: number }) => void;
  /** The person is done with the menu `menu` in a browser's window (`contextMenu`). */
  readonly menuDone: (menu: string, chosen: number | null) => void;
  /** Lists the saved addresses `rows` under the field that asked as `ask`, in `look`. */
  readonly showAutofill: (ask: string, rows: ReadonlyArray<string>, look: OverlayLook) => void;
  /** The app's menus' look, for what the app draws over a tab. */
  readonly overlayLook: (look: OverlayLook) => void;
  /** Opens the browser's windows, or brings the one used last forward (`openWindow`). */
  readonly openWindow: () => void;
  /** Closes `id`'s window: a shared one's tabs put away with it, a private one's closed. */
  readonly closeWindow: (id: BrowserWindowId) => void;
  /** Closes every window of `kind`, as `closeWindow` closes one, asked from `from`'s window. */
  readonly closeWindows: (kind: BrowserWindowKind, from: Sender) => void;
  /**
   * Closes the tabs `refs`, as the person closes them, a crashed one too; the last private tab,
   * while a private download still comes in, once the person agrees to cancel it, and one whose
   * page holds work not saved once they agree to leave it. `closing` runs just before they
   * close, when all of them do.
   */
  readonly closeTabs: (refs: ReadonlyArray<BrowserTabRef>, closing?: () => void) => void;
  /** A tab dragged out of the strip of `from`'s window, which holds the pointer (`dragTab`). */
  readonly dragTab: (
    asked: Extract<DesktopBrowserCommand, { readonly _tag: "dragTab" }>,
    from: BrowserWindowId,
  ) => void;
  /** Settings opens in the main window, at the list of its pages, which comes forward. */
  readonly signIns: () => void;
  /** Keeps the zoom the person gave `ref`'s page for its site. */
  readonly zoomed: (ref: BrowserTabRef, contents: WebContents) => void;
  /** Asks where to save `ref`'s page, as a web page with its files or as one file, and saves it there. */
  readonly savePage: (ref: BrowserTabRef) => void;
  /** Asks where to save `ref`'s page as a PDF, and saves it there. */
  readonly savePdf: (ref: BrowserTabRef) => void;
  /** The QR code of `text`, copied or saved where the person picks, over `from`'s window. */
  readonly qrCode: (
    asked: Extract<DesktopBrowserCommand, { readonly _tag: "qrCode" }>,
    from: BrowserWindowId,
  ) => void;
  /** The system's share menu for `ref`'s page, at `at` in its window's page. */
  readonly share: (ref: BrowserTabRef, at: { readonly x: number; readonly y: number }) => void;
  /** Opens `ref`'s developer tools where they were last docked, or closes them. */
  readonly devTools: (ref: BrowserTabRef) => void;
  /** Moves `ref`'s developer tools to `dock`, where the next open too. */
  readonly devToolsDock: (ref: BrowserTabRef, dock: DevToolsDock) => void;
  /** The docked developer tools' size, for every tab. */
  readonly devToolsSize: (size: DevToolsSize) => void;
  /** Ends the process `pid`, when it runs the browser's tabs alone. */
  readonly endProcess: (pid: number) => void;
  /** `id`'s window fills the screen, or stops filling it. */
  readonly fullscreen: (id: BrowserWindowId) => void;
  /** Shows `ref`'s page's article over it, or the page again. */
  readonly reader: (ref: BrowserTabRef, on: boolean) => void;
  /** Reads every tab's media again. */
  readonly readMedia: () => void;
  /** The browser's home page: an address the person gave, or `null` for a new tab's. */
  readonly homePage: () => string | null;
  /** Gives `ref`'s page the keys, once its window has them. */
  readonly focusPage: (ref: BrowserTabRef) => void;
  /** Turns caret browsing on or off, and keeps whether turning it on asks first. */
  readonly caret: (caret: { readonly on: boolean; readonly ask: boolean }) => void;
  readonly changed: () => void;
  readonly runFork: (effect: Effect.Effect<void>) => void;
  /** The extensions of the shared tabs, which carry out the person's commands on them. */
  readonly extensions: Pick<BrowserExtensions, "command" | "choosePanel">;
  /** The sites installed as apps (decision 0175). */
  readonly apps: {
    /** Installs the site of `ref`'s page as an app, named `name`, and moves the tab to its window. */
    readonly install: (ref: BrowserTabRef, name: string) => void;
    /** Moves `ref`, on an installed app's page, to a window of the app. */
    readonly openInApp: (ref: BrowserTabRef) => void;
    /** Moves the tab of an app's window to the browser's window used last. */
    readonly openInBrowser: (ref: BrowserTabRef) => void;
    /** Opens `ref`'s page in the other browser offered for its protected video (decision 0177). */
    readonly openElsewhere: (ref: BrowserTabRef) => void;
    readonly launch: (app: BrowserAppId) => void;
    readonly uninstall: (app: BrowserAppId) => void;
  };
}): {
  readonly command: (asked: DesktopBrowserCommand, from: Sender) => void;
  /**
   * A new window in front, on `pages`, the first in front, or on a new tab
   * when there are none; asked again while it opens, one is enough.
   */
  readonly openFirstTab: (pages?: ReadonlyArray<string>) => void;
} => {
  const { browser, permissions, strip, show, runFork } = options;
  /**
   * The window a tab asked for from `from` goes to: that window, or for the
   * main window's page and an app's window the browser's shared one used last, and
   * for a pop-up the one of its kind.
   */
  const windowFor = (from: Sender) => {
    if (from === "main") return options.personWindow();
    if (!strip.holdsOne(from)) return from;
    return strip.kindOf(from) === "private"
      ? (strip.lastUsed("private") ?? strip.newWindow("private"))
      : options.personWindow();
  };
  /** The kind of the window `id`; a window gone is taken for a shared one, as the main window's page asks. */
  const kindIn = (id: BrowserWindowId): BrowserWindowKind => strip.kindOf(id) ?? "shared";
  /** The app's page `ref` shows now, if any. */
  const internalOf = (ref: BrowserTabRef) => {
    const tab = browser.tab(ref);
    const blank = tab === undefined ? browser.asleep(ref)?.url === "" : blankPage(tab.contents);
    return blank ? (strip.at(ref)?.internal ?? null) : null;
  };
  /**
   * Where a sleeping tab goes as `asked` wakes it: what takes it to another page waits for none
   * of the one it had. `null`: there is no such page.
   */
  const wakesTo = (asked: DesktopBrowserCommand, asleep: SleepingTab): WakesTo | null => {
    const { pages } = asleep;
    switch (asked._tag) {
      case "go":
        return typedAddress(asked.input, options.searchEngine());
      case "home": {
        const page = options.homePage();
        return page === null ? { url: "about:blank" } : typedAddress(page, options.searchEngine());
      }
      case "back":
        return entryBeside(asleep, -1);
      case "forward":
        return entryBeside(asleep, 1);
      case "goToEntry":
        return pages?.pages[asked.index] === undefined || asked.index === pages.index
          ? null
          : { entry: asked.index };
      case "reload":
        return pages === null ? "page" : { entry: pages.index };
      default:
        return "page";
    }
  };
  /** The pages of `ref` now, to go back and forward to: none for a tab that is gone. */
  const pagesOf = (ref: BrowserTabRef) => {
    const tab = browser.tab(ref);
    return tab === undefined ? (browser.asleep(ref)?.history ?? null) : historyOf(tab.contents);
  };
  /**
   * A new tab of the person's, of `kind`, in front of `into` unless
   * `behind`, beside `beside` when it is there, at `url`, `bare` where they
   * gave it with no scheme, or blank, or on the pages of `history`. A copy of a shared tab is the person's alone, with no
   * bot on it.
   */
  const opening = Effect.fn("DesktopBrowser.openForPerson")(
    function* (
      input: {
        readonly url: string | null;
        readonly bare?: boolean;
        readonly kind: BrowserWindowKind;
        readonly history?: TabHistory | null;
        readonly behind?: boolean;
      },
      beside: BrowserTabRef | null,
      into: BrowserWindowId,
      at: { readonly index: number; readonly group: TabGroupId | null } | null = null,
      ref?: BrowserTabRef,
    ) {
      const history = input.history ?? null;
      const tab = yield* browser
        .openForPerson({
          private: input.kind === "private",
          ref,
          ...(history === null ? {} : { history }),
        })
        // A new window its first tab never came to is gone with it.
        .pipe(Effect.onError(() => Effect.sync(() => strip.dropEmpty(into))));
      strip.openedByPerson(tab.ref, input.kind, beside, into);
      if (at !== null) strip.move(tab.ref, at.index, at.group);
      if (input.behind !== true) show(tab.ref);
      const { url, bare = false } = input;
      if (url !== null && history === null) {
        tab.go(url, () => void tab.contents.loadURL(url).catch(() => undefined), { bare });
      }
      return tab.ref;
    },
    Effect.catch((error) => Effect.logWarning("Opening a tab failed", error)),
  );
  const open = (...args: Parameters<typeof opening>) => runFork(opening(...args));
  /**
   * The tabs a window named as it asked for them, until they open, with what
   * it asked of each meanwhile, as an address typed in a new tab's bar and
   * sent before the tab is there: each is carried out once it opens.
   */
  const coming = new Map<BrowserTabRef, Array<() => void>>();
  let firstTab = false;
  const openFirstTab = (pages: ReadonlyArray<string> = []) => {
    if (firstTab) return;
    firstTab = true;
    const into = strip.newWindow("shared");
    const [first, ...rest] = pages;
    runFork(
      Effect.ensuring(
        first === undefined
          ? opening({ url: null, kind: "shared" }, null, into)
          : // The first shows the window; the others open after it, behind it, in their order.
            Effect.andThen(
              opening({ url: first, kind: "shared" }, null, into),
              Effect.forEach(
                rest,
                (url) => opening({ url, kind: "shared", behind: true }, null, into),
                { discard: true },
              ),
            ),
        Effect.sync(() => {
          firstTab = false;
        }),
      ),
    );
  };
  /**
   * The closed tab `closed` as it was, in `into`, a window of `kind`: at `index` there, pinned or
   * in `group` as it was, which comes back with it, on its pages or the app's
   * own page it showed. Answers its new ref.
   */
  const reopenTab = Effect.fn("DesktopBrowser.reopenTab")(function* (
    kind: BrowserWindowKind,
    closed: ClosedTab,
    into: BrowserWindowId,
    index: number,
    group: DesktopTabGroup | null,
  ) {
    const tab = yield* browser.openForPerson({
      private: kind === "private",
      ...(closed.history === null
        ? closed.url === ""
          ? {}
          : { url: closed.url }
        : { history: closed.history }),
    });
    strip.openedByPerson(tab.ref, kind, null, into);
    if (closed.pinned) strip.pin(tab.ref, true);
    else if (group !== null) strip.join(tab.ref, group);
    strip.move(tab.ref, index, closed.pinned ? null : (group?.id ?? null));
    // Drawn while the tab is on its blank page, as it was.
    if (closed.internal !== null) strip.showPage(tab.ref, closed.internal);
    return tab.ref;
  });
  /**
   * Opens again what was closed in a window of `kind`, as Chrome does: a tab
   * or a group in the window it was in, or `asking` once that is gone, in
   * front; a window put away, on the screen again; an earlier launch's, whole again.
   */
  const reopen = (kind: BrowserWindowKind, entry: Closed, asking: BrowserWindowId) => {
    if (entry.kind === "earlier") {
      options.reopenEarlier(entry.kept);
      // The window asked from may have been made for this alone, and the one opened again is its own.
      strip.dropEmpty(asking);
      return;
    }
    if (entry.kind === "window") {
      const inFront = strip.front(entry.window) ?? strip.order(entry.window)[0];
      if (inFront !== undefined) show(inFront);
      return;
    }
    const into =
      entry.window !== null && strip.windows().includes(entry.window) ? entry.window : asking;
    const tabs = entry.kind === "tab" ? [entry.tab] : entry.tabs;
    runFork(
      Effect.forEach(tabs, (tab, at) =>
        reopenTab(kind, tab, into, entry.index + at, entry.group),
      ).pipe(
        Effect.andThen(([first]) =>
          Effect.sync(() => {
            if (first !== undefined) show(first);
          }),
        ),
        Effect.catch((error) => Effect.logWarning("Opening a closed tab again failed", error)),
      ),
    );
  };
  /** Closes the tabs of `ref`'s window that `which` picks, but the pinned ones. */
  const closeMany = (ref: BrowserTabRef, which: (index: number, at: number) => boolean): void => {
    const id = strip.windowOf(ref);
    const order = id === undefined ? [] : [...strip.order(id)];
    const at = order.indexOf(ref);
    if (at === -1) return;
    options.closeTabs(
      order.filter(
        (each, index) => each !== ref && which(index, at) && strip.at(each)?.pinned !== true,
      ),
    );
  };
  const command = (asked: DesktopBrowserCommand, from: Sender) => {
    const used = (ref: BrowserTabRef) => runFork(browser.personUsed(ref));
    switch (asked._tag) {
      case "open": {
        const { input } = asked;
        const to =
          input === undefined || input.trim() === ""
            ? { url: null }
            : typedAddress(input, options.searchEngine());
        // Beside a tab, in that tab's window, of its kind.
        const beside = asked.beside ?? null;
        const into = (beside === null ? undefined : strip.windowOf(beside)) ?? windowFor(from);
        const named = asked.tab;
        if (named === undefined) {
          open({ ...to, kind: kindIn(into) }, beside, into, asked.at ?? null);
          return;
        }
        if (coming.has(named)) return;
        coming.set(named, []);
        runFork(
          Effect.ensuring(
            opening({ ...to, kind: kindIn(into) }, beside, into, asked.at ?? null, named),
            Effect.sync(() => {
              const waiting = coming.get(named) ?? [];
              coming.delete(named);
              for (const each of waiting) each();
            }),
          ),
        );
        return;
      }
      case "newWindow": {
        const { input } = asked;
        const to =
          input === undefined || input.trim() === ""
            ? { url: null }
            : typedAddress(input, options.searchEngine());
        open({ ...to, kind: asked.kind }, null, strip.newWindow(asked.kind));
        return;
      }
      case "editField":
        options.editField(from, asked.edit);
        return;
      case "setFullUrls":
        options.fullUrls(asked.on);
        return;
      case "closeTabs":
        options.closeTabs(asked.tabs);
        return;
      case "closeWindow":
        if (from !== "main") options.closeWindow(from);
        return;
      case "closeWindows":
        options.closeWindows(asked.kind, from);
        return;
      case "nameWindow":
        if (from !== "main") strip.name(from, asked.name.trim());
        return;
      case "editGroup": {
        const { group, ...change } = asked;
        if (strip.editGroup(group, change)) return;
        // Collapsed with nothing else to show, the group gives the front to a new tab, as in Chrome.
        const last = strip.tabsOf(group).at(-1);
        const id = last === undefined ? undefined : strip.windowOf(last);
        if (id === undefined) return;
        runFork(
          opening({ url: null, kind: kindIn(id) }, null, id).pipe(
            Effect.andThen(() => Effect.sync(() => strip.editGroup(group, change))),
          ),
        );
        return;
      }
      case "ungroup":
        strip.dissolve(asked.group);
        return;
      case "linkGroup":
        strip.linkGroup(asked.group, asked.saved);
        return;
      case "openSavedGroup": {
        // As a group closed whole opens again: its tabs last of the window, its first in front.
        // A saved group is the server's, so its tabs are shared ones: a private window opens none.
        const asking = windowFor(from);
        const into = asked.newWindow
          ? strip.newWindow("shared")
          : kindIn(asking) === "shared"
            ? asking
            : (strip.lastUsed("shared") ?? strip.newWindow("shared"));
        const group: DesktopTabGroup = {
          id: strip.newGroupId(),
          title: asked.title,
          color: asked.color,
          collapsed: false,
          saved: asked.saved,
        };
        const start = strip.order(into).length;
        runFork(
          Effect.forEach(asked.urls, (url, at) =>
            reopenTab(
              "shared",
              { url, internal: null, pinned: false, history: null },
              into,
              start + at,
              group,
            ),
          ).pipe(
            Effect.andThen(([first]) =>
              Effect.sync(() => {
                if (first !== undefined) show(first);
                else strip.dropEmpty(into);
              }),
            ),
            Effect.catch((error) =>
              Effect.logWarning("Opening a saved group failed", error).pipe(
                Effect.andThen(Effect.sync(() => strip.dropEmpty(into))),
              ),
            ),
          ),
        );
        return;
      }
      case "moveGroup": {
        // Moved to another window, it opens there, on its tab in front.
        const shown = strip.moveGroup(asked.group, asked.to, asked.index ?? null);
        if (shown !== null) show(shown);
        return;
      }
      case "closeGroup": {
        // Kept whole, to open again as the group it was.
        const { group } = asked;
        options.closeTabs(strip.tabsOf(group), () => strip.closingGroup(group, pagesOf));
        return;
      }
      case "reopen": {
        // What was closed opens again in a window of the kind it was closed in.
        const into = windowFor(from);
        const kind = kindIn(into);
        const entry = strip.reopen(kind, asked.entry ?? null);
        if (entry !== undefined) reopen(kind, entry, into);
        return;
      }
      case "openPage": {
        const { page } = asked;
        // From a private window, the pages Chrome opens in Incognito open there: the downloads,
        // which lists that kind's own, and the bookmarks, which reads and edits the person's,
        // its links opening in private tabs. The history, the site settings and the extensions
        // open in the shared window used last, as Chrome opens its history and settings in a
        // normal window (Read, Chromium at cdfd87f8, `incognito_allowed_url.cc`).
        const asking = windowFor(from);
        const into =
          kindIn(asking) === "shared" || PRIVATE_PAGES.has(page) ? asking : options.personWindow();
        const kind = kindIn(into);
        const showing = strip
          .all()
          .find((ref) => internalOf(ref) === page && strip.at(ref)?.kind === kind);
        if (showing !== undefined) {
          show(showing);
          return;
        }
        // A new tab in front takes the page; any other tab keeps its own.
        const inFront = strip.front(into);
        const blank = inFront === null ? undefined : browser.tab(inFront);
        if (
          inFront !== null &&
          blank !== undefined &&
          internalOf(inFront) === null &&
          blankPage(blank.contents)
        ) {
          strip.showPage(inFront, page);
          show(inFront);
          return;
        }
        runFork(
          Effect.gen(function* () {
            const tab = yield* browser.openForPerson({ private: kind === "private" });
            strip.openedByPerson(tab.ref, kind, null, into);
            strip.showPage(tab.ref, page);
            show(tab.ref);
          }).pipe(Effect.catch((error) => Effect.logWarning("Opening a page failed", error))),
        );
        return;
      }
      case "openWindow":
        options.openWindow();
        return;
      case "setSearchEngine":
        options.searchEngines.setDefault(asked.engine);
        return;
      case "saveSearchEngine":
        options.searchEngines.save(asked.engine);
        return;
      case "removeSearchEngine":
        options.searchEngines.remove(asked.engine);
        return;
      case "setSearchSuggest":
        options.searchEngines.suggest(asked.on);
        return;
      case "signIns":
        options.signIns();
        return;
      case "readMedia":
        options.readMedia();
        return;
      case "contextMenu":
        // Only a browser's window draws a menu.
        if (from !== "main") options.menuDone(asked.menu, asked.chosen);
        return;
      case "fullscreen":
        if (from !== "main") options.fullscreen(from);
        return;
      case "suggestPassword":
        runFork(browser.suggestPassword(asked.tab));
        return;
      case "dismissLoginOffer":
        browser.dismissLoginOffer(asked.tab, asked.offer);
        return;
      case "answerSignIn":
        browser.answerSignIn(asked.tab, asked.signIn, {
          username: asked.username,
          password: asked.password,
        });
        return;
      case "cancelSignIn":
        browser.cancelSignIn(asked.tab, asked.signIn);
        return;
      case "answerDialog":
        browser.tab(asked.tab)?.dialogs.answer(asked.dialog, asked.accept);
        return;
      case "dismissFormOffer":
        browser.dismissFormOffer(asked.tab, asked.offer);
        return;
      case "showAutofill":
        // Only a browser's window lists them, under its tab's field: the one told of the ask.
        if (from !== "main") options.showAutofill(asked.ask, asked.rows, asked.look);
        return;
      case "overlayLook":
        options.overlayLook(asked.look);
        return;
      case "caret":
        options.caret({ on: asked.on, ask: asked.ask });
        return;
      case "qrCode":
        if (from !== "main") options.qrCode(asked, from);
        return;
      case "endProcess":
        options.endProcess(asked.pid);
        return;
      case "devToolsSize":
        options.devToolsSize(asked.size);
        return;
      case "openDownload":
      case "showDownload":
      case "pauseDownload":
      case "resumeDownload":
      case "cancelDownload":
      case "retryDownload":
      case "keepDownload":
      case "discardDownload":
      case "removeDownload":
      case "dragDownload":
      case "seeDownloads":
      case "clearDownloads":
      case "chooseDownloadFolder":
      case "askWhereToSave":
        options.downloads(asked, from);
        return;
      case "forgetVisit":
        options.history.forget((visit) => visit.url === asked.url);
        options.changed();
        return;
      case "forgetSite": {
        const site = siteOfVisit(asked.url);
        if (site === null) return;
        options.history.forget((visit) => siteOfVisit(visit.url) === site);
        options.changed();
        return;
      }
      case "setExtension":
      case "pinExtension":
      case "loadUnpacked":
      case "reloadExtension":
      case "removeExtension":
      case "clearExtensionErrors":
      case "addExtension":
      case "answerReview":
      case "updateExtension":
      case "extensionOptions":
      case "setExtensionShortcut":
      case "setExtensionShortcutScope":
      case "typingExtensionShortcut":
      case "setExtensionSiteAccess":
      case "allowExtensionOnSite":
      case "setBlockedSites":
      case "extensionPopup":
        options.extensions.command(asked);
        return;
      // Only a browser window has a side panel.
      case "sidePanel":
        if (from !== "main") options.extensions.choosePanel(from, asked.extension);
        return;
      case "decideSite":
      case "resetSite":
      case "askSiteApp": {
        // The private windows' sites keep their own decisions; with no tab, the shared tabs' are changed.
        const tab = asked.tab === null ? null : browser.tab(asked.tab);
        if (tab === undefined) return;
        if (asked._tag === "decideSite")
          permissions.decide(tab, asked.origin, asked.permission, asked.decision);
        else if (asked._tag === "askSiteApp") permissions.askApp(tab, asked.origin, asked.scheme);
        else permissions.forget(tab, asked.origin);
        options.changed();
        return;
      }
      case "clearData": {
        const { since } = asked;
        if (asked.history) options.history.forget((visit) => since === null || visit.at >= since);
        if (asked.downloads) options.forgetDownloads(since);
        if (asked.cache) {
          options
            .clearCache()
            .catch((error: unknown) =>
              runFork(Effect.logWarning("Emptying the browser's cache failed", error)),
            );
        }
        options.changed();
        return;
      }
      case "launchApp":
        options.apps.launch(asked.app);
        return;
      case "uninstallApp":
        options.apps.uninstall(asked.app);
        return;
      default:
        break;
    }
    const waiting = coming.get(asked.tab);
    if (waiting !== undefined) {
      waiting.push(() => command(asked, from));
      return;
    }
    if (strip.at(asked.tab) === undefined) return;
    switch (asked._tag) {
      case "move":
        strip.move(asked.tab, asked.index, asked.group);
        return;
      case "groupTab": {
        const group = strip.group(asked.tab, asked.group);
        if (asked.group === null && group !== null && from !== "main") options.editGroup(group);
        return;
      }
      case "ungroupTab":
        strip.ungroup(asked.tab);
        return;
      case "pin":
        strip.pin(asked.tab, asked.pinned);
        return;
      case "closeOthers":
        closeMany(asked.tab, () => true);
        return;
      case "closeToRight":
        closeMany(asked.tab, (index, at) => index > at);
        return;
      case "tabMenu":
        if (from !== "main") options.tabMenu(asked.tab, asked.at);
        return;
      case "moveToWindow":
        // To a new window, or to another, where it was let go or last, in front there.
        strip.moveTo(asked.tab, asked.to, asked.index ?? null);
        show(asked.tab);
        return;
      case "dragTab":
        if (from !== "main") options.dragTab(asked, from);
        return;
      case "installApp":
        options.apps.install(asked.tab, asked.name);
        return;
      case "openInApp":
        options.apps.openInApp(asked.tab);
        return;
      case "openInBrowser":
        options.apps.openInBrowser(asked.tab);
        return;
      case "openElsewhere":
        options.apps.openElsewhere(asked.tab);
        return;
      default:
        break;
    }
    // A tab whose page crashed has none: it shows, closes, and opens its page again.
    if (strip.at(asked.tab)?.crashed != null) {
      switch (asked._tag) {
        case "close":
          return options.closeCrashed(asked.tab);
        case "show":
          return show(asked.tab);
        case "select":
          return options.select(asked.tab, asked.how);
        case "reload":
          return options.revive(asked.tab, null);
        case "go":
          return options.revive(asked.tab, typedAddress(asked.input, options.searchEngine()));
        default:
          return;
      }
    }
    // Nor has a tab that sleeps: what asks for its page wakes it first.
    const asleep = browser.asleep(asked.tab);
    if (asleep !== undefined) {
      switch (asked._tag) {
        case "close":
          return options.closeTabs([asked.tab]);
        case "show":
          return show(asked.tab);
        case "focusPage":
          return options.focusPage(asked.tab);
        case "select":
          return options.select(asked.tab, asked.how);
        case "mute":
          browser.muteAsleep(asked.tab, asked.muted);
          return options.changed();
        case "duplicate":
          if (asleep.history === null) return;
          return open(
            { url: asleep.url, kind: "shared", history: asleep.history },
            asked.tab,
            strip.windowOf(asked.tab) ?? windowFor(from),
          );
        case "stop":
          return browser.stopWaking(asked.tab);
        case "pasteAndGo":
          // Nothing copied goes nowhere, and wakes no page.
          runFork(
            Effect.promise(options.clipboardText).pipe(
              Effect.map((input) => {
                if (input !== "") command({ _tag: "go", tab: asked.tab, input }, from);
              }),
            ),
          );
          return;
        // As the page loads on its way back, its site may ask for a certificate of the person's.
        case "answerSite":
          return permissions.answer(asked.tab, asked.prompt, asked.answer);
        // What was said of the page that is gone.
        case "media":
        case "mediaSeek":
        case "stopFinding":
        case "endPasskey":
        case "openPopup":
        case "proceedUnsafe":
        case "certificateWarnings":
          return;
        default: {
          const to = wakesTo(asked, asleep);
          if (to === null) return;
          if (to !== "page") used(asked.tab);
          // A new tab's page has none of the app's pages on it.
          if (asked._tag === "home" && options.homePage() === null) strip.showPage(asked.tab, null);
          runFork(
            browser.wake(asked.tab, to).pipe(
              Effect.flatMap((went) =>
                Effect.sync(() => {
                  // Going there was what was asked.
                  if (!went || to === "page") command(asked, from);
                }),
              ),
              Effect.catch((error) => Effect.logWarning("A tab did not open again", error)),
            ),
          );
          return;
        }
      }
    }
    const tab = browser.tab(asked.tab);
    if (tab === undefined || tab.contents.isDestroyed()) return;
    const { contents } = tab;
    const load = ({ url, bare }: GivenAddress) =>
      tab.go(url, () => void contents.loadURL(url).catch(() => undefined), { bare });
    switch (asked._tag) {
      case "close":
        options.closeTabs([asked.tab]);
        return;
      case "show":
        show(asked.tab);
        return;
      case "focusPage":
        options.focusPage(asked.tab);
        return;
      case "select":
        options.select(asked.tab, asked.how);
        return;
      case "go":
        used(asked.tab);
        load(typedAddress(asked.input, options.searchEngine()));
        return;
      case "pasteAndGo":
        runFork(
          Effect.promise(options.clipboardText).pipe(
            Effect.map((input) => {
              if (input === "" || contents.isDestroyed()) return;
              used(asked.tab);
              load(typedAddress(input, options.searchEngine()));
            }),
          ),
        );
        return;
      case "back":
        used(asked.tab);
        if (contents.navigationHistory.canGoBack())
          tab.go(entryAt(contents, -1), () => contents.navigationHistory.goBack());
        return;
      case "forward":
        used(asked.tab);
        if (contents.navigationHistory.canGoForward())
          tab.go(entryAt(contents, 1), () => contents.navigationHistory.goForward());
        return;
      case "home": {
        used(asked.tab);
        const page = options.homePage();
        if (page !== null) {
          load(typedAddress(page, options.searchEngine()));
          return;
        }
        // A new tab's page is the tab's blank one, with none of the app's pages on it.
        strip.showPage(asked.tab, null);
        if (blankPage(contents)) return;
        load({ url: "about:blank", bare: false });
        return;
      }
      case "goToEntry": {
        const { navigationHistory } = contents;
        if (asked.index >= navigationHistory.length()) return;
        if (asked.index === navigationHistory.getActiveIndex()) return;
        used(asked.tab);
        tab.go(navigationHistory.getEntryAtIndex(asked.index).url, () =>
          navigationHistory.goToIndex(asked.index),
        );
        return;
      }
      case "reload": {
        used(asked.tab);
        const failed = strip.at(asked.tab)?.failed ?? null;
        tab.go(failed?.url ?? null, () => {
          if (failed === null && asked.skipCache === true) contents.reloadIgnoringCache();
          else if (failed === null) contents.reload();
          else contents.loadURL(failed.url).catch(() => undefined);
        });
        return;
      }
      case "duplicate": {
        // On the same pages, to go back and forward to as the tab does.
        const history = historyOf(contents);
        const url = strip.at(asked.tab)?.failed?.url ?? (contents.getURL() || null);
        if (history === null && (url === null || url === "about:blank")) return;
        open(
          { url, kind: kindOfTab(tab), history },
          asked.tab,
          strip.windowOf(asked.tab) ?? windowFor(from),
        );
        return;
      }
      case "mute":
        contents.setAudioMuted(asked.muted);
        options.changed();
        return;
      case "media":
        // Like muting, it plays with the page's sound and video, not with the page: the bots go on.
        runFork(mediaAction(contents, asked.action));
        return;
      case "mediaSeek":
        runFork(mediaSeek(contents, asked.time));
        return;
      case "reader":
        // Reading is looking, not using the page: the bots go on.
        options.reader(asked.tab, asked.on);
        return;
      case "stop":
        tab.dialogs.stop();
        return;
      case "zoom":
        zoomPage(contents, asked.to);
        options.zoomed(asked.tab, contents);
        options.changed();
        return;
      case "find": {
        // Finding is looking, not using the page: the bots go on.
        if (asked.text === "") return;
        const again = strip.find(asked.tab, asked.text);
        contents.findInPage(asked.text, { forward: asked.forward, findNext: !again });
        return;
      }
      case "stopFinding":
        strip.find(asked.tab, "");
        if (!asked.closed) {
          contents.stopFindInPage("clearSelection");
          return;
        }
        contents.stopFindInPage("keepSelection");
        contents.focus();
        return;
      case "systemPrint":
        // The system's own dialog, which prints the page as it chooses.
        contents.print();
        return;
      case "devTools":
        // Looking at the page, not using it: a bot on the tab goes on, its
        // driver beside the tools on the page's debugger. A tab with no page has none to look at.
        if (!blankPage(contents)) options.devTools(asked.tab);
        return;
      case "devToolsDock":
        options.devToolsDock(asked.tab, asked.dock);
        return;
      case "savePdf":
        options.savePdf(asked.tab);
        return;
      case "share":
        if (!blankPage(contents)) options.share(asked.tab, asked.at);
        return;
      case "savePage":
        if (!blankPage(contents)) options.savePage(asked.tab);
        return;
      case "viewSource": {
        // Only a website's page has a source to show; the tab of it is the person's.
        const source = `view-source:${contents.getURL()}`;
        if (pageMayGo(source)) {
          open(
            { url: source, kind: kindOfTab(tab) },
            asked.tab,
            strip.windowOf(asked.tab) ?? windowFor(from),
          );
        }
        return;
      }
      case "proceedUnsafe": {
        // The person's alone: never while a bot is on the tab.
        const url = options.certificates.proceed(tab);
        if (url === null) return;
        used(asked.tab);
        load({ url, bare: false });
        return;
      }
      case "certificateWarnings":
        if (!options.certificates.warnAgain(tab)) return;
        used(asked.tab);
        tab.go(null, () => contents.reload());
        return;
      case "openPopup":
        options.openPopup(tab, asked.popup);
        return;
      case "answerSite":
        permissions.answer(asked.tab, asked.prompt, asked.answer);
        return;
      case "endPasskey": {
        const tab = browser.tab(asked.tab);
        if (tab !== undefined) runFork(tab.driver.endPasskey);
        return;
      }
    }
  };
  return { command, openFirstTab };
};
