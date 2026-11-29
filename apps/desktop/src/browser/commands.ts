// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserTabRef } from "@j3-bots/contracts";
import type { BrowserPlace, DesktopBrowserCommand, DesktopDownload } from "@j3-bots/desktop-bridge";
import * as Effect from "effect/Effect";
import { type DownloadItem, shell, type WebContents } from "electron";
import { typedAddress } from "./address.ts";
import { siteOfVisit } from "./history.ts";
import type { HistoryStore } from "./historyStore.ts";
import type { DesktopBrowser } from "./host.ts";
import type { PagePermissions } from "./pagePermissions.ts";
import type { Places } from "./places.ts";

// What the person asks of the browser from the app's windows: the toolbar,
// the menu, the tab strip and the shortcuts.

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

/** Whether `contents` is on its blank page: a new tab, or one of the app's own pages. */
const blankPage = (contents: WebContents) => {
  const url = contents.getURL();
  return url === "" || url === "about:blank";
};

/** A download the list shows, with the file behind it. */
export interface Download {
  /** The download, while this launch of the app runs it; `null` for one listed from before. */
  readonly item: DownloadItem | null;
  entry: DesktopDownload;
  /** Where the file is in the person's downloads folder, once it is there. */
  file: string | null;
  /** A private tab's: listed while the app runs, never kept for the next launch. */
  readonly private: boolean;
  /** The person had the list open since it began, or since it ended. */
  seen: boolean;
}

/**
 * Carries out the person's commands on `browser`, each from the window of
 * the place given with it.
 */
export const makeCommand = (options: {
  readonly browser: DesktopBrowser;
  readonly permissions: PagePermissions;
  readonly places: Places;
  readonly downloads: ReadonlyMap<string, Download>;
  /** Takes every download that is no longer coming in off the list. */
  readonly clearDownloads: () => void;
  /** Every download on the list is seen. */
  readonly seeDownloads: () => void;
  readonly history: HistoryStore;
  /** Empties the shared tabs' cache: the pages' files kept to load them faster. */
  readonly clearCache: () => Promise<void>;
  /** Shows the tab in front in `place`, opening the browser's window for it, as asked from `from`'s. */
  readonly show: (ref: BrowserTabRef, place: BrowserPlace, from: BrowserPlace) => void;
  /** Opens the tab's own menu in `from`'s window, `at` there. */
  readonly tabMenu: (
    ref: BrowserTabRef,
    from: BrowserPlace,
    at: { readonly x: number; readonly y: number },
  ) => void;
  /** The person is done with the menu `menu` in `from`'s window (`contextMenu`). */
  readonly menuDone: (menu: string, chosen: number | null, from: BrowserPlace) => void;
  /** The tab is dragged out of `from`'s strip, or dropped (`drag` in `DesktopBrowserCommand`). */
  readonly dragged: (
    asked: Extract<DesktopBrowserCommand, { readonly _tag: "drag" }>,
    from: BrowserPlace,
  ) => void;
  /** Where `from`'s strip would put a tab dragged over it from the other place. */
  readonly dragTarget: (ref: BrowserTabRef, from: BrowserPlace, index: number | null) => void;
  readonly closeWindow: () => void;
  /** Brings the browser's own window in front of the person, if it is open. */
  readonly raiseWindow: () => void;
  /** Opens the browser in its own window, or brings that window forward. */
  readonly openWindow: () => void;
  /** Done once the last run's tabs are open again, or at once when none were kept. */
  readonly restored: Effect.Effect<void>;
  /** Keeps the zoom the person gave `ref`'s page for its site. */
  readonly zoomed: (ref: BrowserTabRef, contents: WebContents) => void;
  /** Asks where to save `ref`'s page as a PDF, and saves it there. */
  readonly savePdf: (ref: BrowserTabRef) => void;
  /** `place`'s window fills the screen, or stops filling it. */
  readonly fullscreen: (place: BrowserPlace) => void;
  readonly changed: () => void;
  readonly runFork: (effect: Effect.Effect<void>) => void;
}): ((asked: DesktopBrowserCommand, from: BrowserPlace) => void) => {
  const { browser, permissions, places, downloads, show, runFork } = options;
  /** The app's page `ref` shows now, if any. */
  const internalOf = (ref: BrowserTabRef) => {
    const tab = browser.tab(ref);
    return tab !== undefined && blankPage(tab.contents) ? (places.at(ref)?.internal ?? null) : null;
  };
  /**
   * A new tab of the person's in `place`, beside `beside` when there is one,
   * at `url` or blank. Only a private tab's copy is opened from it, to share
   * its partition: a copy of a shared tab is the person's alone, with no bot
   * on it.
   */
  const opening = Effect.fn("DesktopBrowser.openForPerson")(
    function* (
      input: { readonly url: string | null; readonly private: boolean },
      place: BrowserPlace,
      beside: BrowserTabRef | null,
      from: BrowserPlace,
    ) {
      const tab = yield* browser.openForPerson({
        private: input.private,
        ...(beside !== null && input.private ? { opener: beside } : {}),
      });
      places.openedInPlace(tab.ref, tab.private, place, beside);
      show(tab.ref, place, from);
      if (input.url !== null) {
        tab.navigationAsked();
        tab.contents.loadURL(input.url).catch(() => undefined);
      }
    },
    Effect.catch((error) => Effect.logWarning("Opening a tab failed", error)),
  );
  /**
   * The person's tabs on their way to each place: counted as they are asked for, as a tab
   * has its place only once its page is ready, so a first tab is not opened beside them.
   */
  const underWay = new Map<BrowserPlace, number>();
  const forkOpening = (place: BrowserPlace, effect: Effect.Effect<void>) => {
    underWay.set(place, (underWay.get(place) ?? 0) + 1);
    runFork(
      Effect.ensuring(
        effect,
        Effect.sync(() => underWay.set(place, (underWay.get(place) ?? 1) - 1)),
      ),
    );
  };
  const open = (...args: Parameters<typeof opening>) => forkOpening(args[1], opening(...args));
  /** The places a first tab is opening in now: asked again meanwhile, one is enough. */
  const firstTabs = new Set<BrowserPlace>();
  /** Closes the tabs of `ref`'s place that `which` picks, but the pinned ones. */
  const closeMany = (ref: BrowserTabRef, which: (index: number, at: number) => boolean): void => {
    const here = places.inPlace(places.placeOf(ref));
    const at = here.indexOf(ref);
    if (at === -1) return;
    for (const [index, each] of here.entries()) {
      if (each !== ref && which(index, at) && places.at(each)?.pinned !== true) {
        runFork(browser.close(each));
      }
    }
  };
  const command = (asked: DesktopBrowserCommand, from: BrowserPlace) => {
    const used = (ref: BrowserTabRef) => runFork(browser.personUsed(ref));
    switch (asked._tag) {
      case "open": {
        const { input } = asked;
        const url = input === undefined || input.trim() === "" ? null : typedAddress(input);
        open({ url, private: asked.private }, asked.place, null, from);
        return;
      }
      case "openFirstTab": {
        const { place } = asked;
        if (firstTabs.has(place)) return;
        firstTabs.add(place);
        runFork(
          options.restored.pipe(
            Effect.andThen(
              Effect.suspend(() =>
                places.inPlace(place).length > 0 || (underWay.get(place) ?? 0) > 0
                  ? Effect.void
                  : opening({ url: null, private: false }, place, null, from),
              ),
            ),
            Effect.ensuring(Effect.sync(() => firstTabs.delete(place))),
          ),
        );
        return;
      }
      case "reopen": {
        const last = places.reopen();
        if (last === undefined) return;
        open({ url: last.url, private: false }, asked.place, null, from);
        return;
      }
      case "openPage": {
        const { page, place } = asked;
        const showing = places.inPlace(place).find((ref) => internalOf(ref) === page);
        if (showing !== undefined) {
          show(showing, place, from);
          return;
        }
        // A new tab in front takes the page; any other tab keeps its own.
        const inFront = places.front[place];
        const blank = inFront === null ? undefined : browser.tab(inFront);
        if (
          inFront !== null &&
          blank !== undefined &&
          !blank.private &&
          internalOf(inFront) === null &&
          blankPage(blank.contents)
        ) {
          places.showPage(inFront, page);
          return;
        }
        forkOpening(
          place,
          Effect.gen(function* () {
            const tab = yield* browser.openForPerson({ private: false });
            places.openedInPlace(tab.ref, false, place, null);
            places.showPage(tab.ref, page);
            show(tab.ref, place, from);
          }).pipe(Effect.catch((error) => Effect.logWarning("Opening a page failed", error))),
        );
        return;
      }
      case "closeWindow":
        options.closeWindow();
        return;
      case "openWindow":
        options.openWindow();
        return;
      case "raiseWindow":
        options.raiseWindow();
        return;
      case "contextMenu":
        options.menuDone(asked.menu, asked.chosen, from);
        return;
      case "fullscreen":
        options.fullscreen(asked.place);
        return;
      case "dismissLoginOffer":
        browser.dismissLoginOffer(asked.tab, asked.offer);
        return;
      case "openDownload":
      case "showDownload":
      case "cancelDownload": {
        const download = downloads.get(asked.id);
        if (download === undefined) return;
        if (asked._tag === "cancelDownload") download.item?.cancel();
        else if (
          download.entry.inDownloads &&
          download.entry.state === "completed" &&
          download.file !== null
        ) {
          // Only files in the person's downloads folder: a bot's is the server's.
          if (asked._tag === "showDownload") shell.showItemInFolder(download.file);
          else void shell.openPath(download.file);
        }
        return;
      }
      case "clearDownloads":
        options.clearDownloads();
        return;
      case "seeDownloads":
        options.seeDownloads();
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
      case "decideSite":
      case "resetSite": {
        // A private tab's site keeps its own decisions; with no tab, the shared tabs' are changed.
        const tab = asked.tab === null ? null : browser.tab(asked.tab);
        if (tab === undefined) return;
        if (asked._tag === "decideSite")
          permissions.decide(tab, asked.origin, asked.permission, asked.decision);
        else permissions.forget(tab, asked.origin);
        options.changed();
        return;
      }
      case "clearData": {
        const { since } = asked;
        if (asked.history) options.history.forget((visit) => since === null || visit.at >= since);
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
      default:
        break;
    }
    if (places.at(asked.tab) === undefined) return;
    switch (asked._tag) {
      case "move": {
        if (places.placeOf(asked.tab) !== asked.place) show(asked.tab, asked.place, from);
        places.move(asked.tab, asked.place, asked.index);
        return;
      }
      case "pin":
        places.pin(asked.tab, asked.pinned);
        return;
      case "closeOthers":
        closeMany(asked.tab, () => true);
        return;
      case "closeToRight":
        closeMany(asked.tab, (index, at) => index > at);
        return;
      case "tabMenu":
        options.tabMenu(asked.tab, from, asked.at);
        return;
      case "drag":
        options.dragged(asked, from);
        return;
      case "dragTarget":
        options.dragTarget(asked.tab, from, asked.index);
        return;
      default:
        break;
    }
    const tab = browser.tab(asked.tab);
    if (tab === undefined || tab.contents.isDestroyed()) return;
    const { contents } = tab;
    switch (asked._tag) {
      case "close":
        runFork(browser.close(asked.tab));
        return;
      case "show":
        show(asked.tab, asked.place, from);
        return;
      case "go":
        used(asked.tab);
        tab.navigationAsked();
        contents.loadURL(typedAddress(asked.input)).catch(() => undefined);
        return;
      case "back":
        used(asked.tab);
        tab.navigationAsked();
        contents.navigationHistory.goBack();
        return;
      case "forward":
        used(asked.tab);
        tab.navigationAsked();
        contents.navigationHistory.goForward();
        return;
      case "reload": {
        used(asked.tab);
        const failed = places.at(asked.tab)?.failed ?? null;
        tab.navigationAsked();
        if (failed === null) contents.reload();
        else contents.loadURL(failed.url).catch(() => undefined);
        return;
      }
      case "duplicate": {
        const at = places.at(asked.tab);
        const url = at?.failed?.url ?? (contents.getURL() || null);
        if (at === undefined || url === null || url === "about:blank") return;
        open({ url, private: tab.private }, at.place, asked.tab, from);
        return;
      }
      case "mute":
        contents.setAudioMuted(asked.muted);
        options.changed();
        return;
      case "stop":
        contents.stop();
        return;
      case "zoom":
        zoomPage(contents, asked.to);
        options.zoomed(asked.tab, contents);
        options.changed();
        return;
      case "find": {
        // Finding is looking, not using the page: the bots go on.
        if (asked.text === "") return;
        const again = places.find(asked.tab, asked.text);
        contents.findInPage(asked.text, { forward: asked.forward, findNext: !again });
        return;
      }
      case "stopFinding":
        places.find(asked.tab, "");
        contents.stopFindInPage("keepSelection");
        return;
      case "print":
        contents.print();
        return;
      case "savePdf":
        options.savePdf(asked.tab);
        return;
      case "answerSite":
        permissions.answer(asked.tab, asked.prompt, asked.answer);
        return;
    }
  };
  return command;
};
