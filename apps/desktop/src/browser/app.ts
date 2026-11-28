// SPDX-License-Identifier: AGPL-3.0-or-later
import { BrowserTabRef, HTTP_PATHS, type ServerOrigin } from "@j3-bots/contracts";
import {
  BrowserDragOver,
  BrowserLink,
  type BrowserPlace,
  BrowserPlacement,
  BrowserPresence,
  BrowserShortcut,
  BrowserStill,
  BrowserSuggestion,
  BrowserFound,
  BrowserSuggestRequest,
  BrowserHistoryPage,
  BrowserHistoryRequest,
  browserShortcutOf,
  DesktopBrowserCommand,
  type DesktopBrowserTab,
  DesktopBrowserState,
  DesktopDownload,
  IPC_CHANNELS,
} from "@j3-bots/desktop-bridge";
import * as Clock from "effect/Clock";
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
import * as Stream from "effect/Stream";
import {
  app,
  BrowserWindow,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  ipcMain,
  session,
  Menu,
  type NativeImage,
  type Rectangle,
  type WebContents,
} from "electron";
import { electronFetch } from "../electronFetch.ts";
import { onWayland } from "../displayServer.ts";
import { type Language, menuLabel } from "../language.ts";
import { type Download, makeCommand, zoomPage } from "./commands.ts";
import { historyPage, suggestionsFor } from "./history.ts";
import { makeHistoryStore } from "./historyStore.ts";
import { makeKept } from "./kept.ts";
import { BROWSER_PARTITION } from "./policy.ts";
import { type DesktopBrowser, type LocalBrowserEvent, makeDesktopBrowser } from "./host.ts";
import { linkToServer } from "./link.ts";
import { makePlaces } from "./places.ts";
import { tabMenuOf } from "./tabMenu.ts";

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
const encodeShortcut = Schema.encodeSync(BrowserShortcut);
const encodeDragOver = Schema.encodeSync(BrowserDragOver);
const encodeSuggestions = Schema.encodeSync(Schema.Array(BrowserSuggestion));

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

/** The downloads list as it is kept between launches, with where each file is. */
const KeptDownloads = Schema.Struct({
  downloads: Schema.Array(
    Schema.Struct({ entry: DesktopDownload, file: Schema.NullOr(Schema.String) }),
  ),
});

/** The page's address as a tab shows it: empty for a page not loaded yet. */
const shownUrl = (contents: WebContents) => {
  const url = contents.getURL();
  return url === "about:blank" ? "" : url;
};

interface Pane {
  readonly window: BrowserWindow;
  placement: BrowserPlacement;
  /** The tab drawn as a still picture while the page covers it. */
  still: BrowserTabRef | null;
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
  /** The language of the app's own words, for a tab's menu. */
  readonly language: Language;
}): Effect.Effect<DesktopBrowser, never, Scope.Scope | FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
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
    for (const { entry, file } of keptDownloads.get().downloads) {
      downloads.set(entry.id, {
        item: null,
        file,
        entry: entry.state === "progressing" ? { ...entry, state: "interrupted" } : entry,
        private: false,
      });
    }
    const keepDownloads = () =>
      keptDownloads.set({
        downloads: [...downloads.values()]
          .filter((download) => !download.private)
          .map(({ entry, file }) => ({ entry, file })),
      });
    const panes = new Map<BrowserPlace, Pane>([
      ["panel", { window: options.main, placement: { bounds: null, covered: false }, still: null }],
    ]);
    /** The tabs a bot is typing a saved login into, by how many fills run there: each shows as a still. */
    const held = new Map<BrowserTabRef, number>();
    /** The held tabs that had the keys as the hold began, which take them back once it ends. */
    const refocus = new Set<BrowserTabRef>();
    const places = makePlaces(() => changed());
    const { order, front } = places;
    /** The last picture of each tab, made small, for its preview in the strip. */
    const previews = new Map<BrowserTabRef, string>();
    /** The tabs whose picture is taken once their page settles. */
    const settling = yield* FiberMap.make<BrowserTabRef>();

    /** Whether `window` is on the person's screen: shown, and not minimized. */
    const onScreen = (window: BrowserWindow) =>
      !window.isDestroyed() && window.isVisible() && !window.isMinimized();

    const browser = yield* makeDesktopBrowser({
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

    const history = yield* makeHistoryStore(path.join(userData, "browser-history.json"));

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

    /** Whether `ref`'s page is drawn as a view now, in front of a window on screen. */
    const drawn = (ref: BrowserTabRef) => {
      const pane = paneOf(ref);
      return (
        pane !== undefined &&
        front[places.placeOf(ref)] === ref &&
        pane.still !== ref &&
        !pane.placement.covered &&
        pane.placement.bounds !== null &&
        onScreen(pane.window) &&
        browser.tab(ref)?.contents.isDestroyed() === false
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
        failed: at.failed === null ? null : { url: at.failed.slice(0, 8192) },
        internal: url === "" ? at.internal : null,
        pinned: at.pinned,
        audible: contents.isCurrentlyAudible(),
        muted: contents.isAudioMuted(),
        icon: browser.icon(ref),
      };
    };

    const stateNow = (): DesktopBrowserState => ({
      tabs: order.flatMap((ref) => tabNow(ref) ?? []),
      front: { ...front },
      windowOpen: panes.has("window"),
      canReopen: places.canReopen(),
      downloads: [...downloads.values()].map((download) => download.entry).toReversed(),
      history: history.revision(),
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
            // The picture first, then the view goes: the page never shows a hole.
            // Either way, only while it is still to be covered: what covered it may be gone by then.
            const stillCovered = () => !pane.window.isDestroyed() && pane.still === ref;
            void tab.contents.capturePage().then(
              (image) => {
                keepPreview(ref, image);
                if (!stillCovered()) return;
                pane.window.webContents.send(
                  IPC_CHANNELS.browserStill,
                  encodeStill({ tab: ref, image: image.toDataURL() }),
                );
                browser.hide(ref);
              },
              () => {
                if (stillCovered()) browser.hide(ref);
              },
            );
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
        browser.show(ref, pane.window, {
          x: Math.round(bounds.x * scale),
          y: Math.round(bounds.y * scale),
          width: Math.max(0, Math.round(bounds.width * scale)),
          height: Math.max(0, Math.round(bounds.height * scale)),
        });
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

    /** The tab the person looks at in `place`: none while it is not on screen. */
    const lookedAt = (place: BrowserPlace) =>
      (panes.get(place)?.placement.bounds ?? null) === null ? null : front[place];

    // -----------------------------------------------------------------------
    // The browser's own window

    const openWindow = () => {
      const existing = panes.get("window");
      if (existing !== undefined) return existing;
      const window = new BrowserWindow({
        width: 1280,
        height: 860,
        minWidth: 480,
        minHeight: 360,
        show: false,
        title: "J3 Bots",
        backgroundColor: options.backgroundColor(),
        autoHideMenuBar: true,
        webPreferences: {
          preload: options.preload,
          contextIsolation: true,
          sandbox: true,
          nodeIntegration: false,
          webviewTag: false,
        },
      });
      const pane: Pane = { window, placement: { bounds: null, covered: false }, still: null };
      panes.set("window", pane);
      window.once("ready-to-show", () => window.show());
      shelveWhileAway(window);
      window.on("close", () => {
        // Its tabs go beside the conversation; their views go to the shelf first.
        browser.evacuate(window);
        panes.delete("window");
        places.windowClosed();
        runFork(browser.focus(lookedAt("panel")));
        changed();
      });
      window
        .loadURL(`${options.appOrigin}/browser`)
        .catch((error: unknown) =>
          runFork(Effect.logError("Loading the browser's window failed", error)),
        );
      return pane;
    };

    /** Puts `ref` in front of `place`, as the person asked from the window of `asker`. */
    const show = (ref: BrowserTabRef, place: BrowserPlace, asker: BrowserPlace) => {
      const from = places.at(ref)?.place;
      // The tab that leaves the front is kept as it looked, for its preview.
      const leaving = front[place];
      if (leaving !== null && leaving !== ref) capturePreview(leaving);
      if (place === "window") openWindow();
      places.put(ref, place, true);
      const pane = panes.get(place);
      // Sent to the other place, or picked there from this one, the tab is followed there.
      if (pane !== undefined && from !== undefined && (from !== place || asker !== place)) {
        pane.window.focus();
      }
      runFork(browser.focus(ref));
    };

    // -----------------------------------------------------------------------
    // Each tab, as the browser tells of it

    const follow = (event: LocalBrowserEvent) =>
      Effect.sync(() => {
        switch (event.type) {
          case "opened": {
            const { tab, opener } = event;
            places.opened(tab.ref, tab.private, opener);
            watch(tab.ref, tab.contents);
            changed();
            return;
          }
          case "changed":
            changed();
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
            const leftFront = places.closed(event.tab);
            previews.delete(event.tab);
            runFork(FiberMap.remove(settling, event.tab));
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
        changed();
      });
      contents.on("audio-state-changed", changed);
      contents.on("page-title-updated", (_event, title) => {
        const url = shownUrl(contents);
        // The title a page settles on names its visit.
        const last = history.visits()[0];
        if (!isPrivate && url !== "" && last?.url === url) history.visited({ ...last, title });
        changed();
      });
      contents.on("did-navigate-in-page", changed);
      contents.on("did-start-navigation", (details) => {
        if (details.isMainFrame && !details.isSameDocument) places.failed(ref, null);
        changed();
      });
      contents.on("did-navigate", (_event, url) => {
        if (url !== "about:blank") places.navigated(ref, url);
        if (!isPrivate && /^https?:/.test(url)) {
          const byBot = browser.tab(ref)?.botLed() ?? false;
          runFork(
            Effect.map(Clock.currentTimeMillis, (at) =>
              history.visited({ url, title: contents.getTitle(), at, byBot }),
            ),
          );
        }
        changed();
      });
      contents.on("did-fail-load", (_event, code, _description, url, isMainFrame) => {
        // -3: cut short by another navigation, or stopped; not a failure to show.
        if (!isMainFrame || code === -3) return;
        places.failed(ref, url);
      });
      contents.on("zoom-changed", (_event, direction) => {
        zoomPage(contents, direction === "in" ? "in" : "out");
        changed();
      });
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
        if (shortcut === "address" || shortcut === "find") pane.window.webContents.focus();
        pane.window.webContents.send(IPC_CHANNELS.browserShortcut, encodeShortcut(shortcut));
      });
    };

    yield* browser.local.pipe(Stream.runForEach(follow), Effect.forkScoped);

    // -----------------------------------------------------------------------
    // The person's commands

    /** Opens `ref`'s own menu where the pointer is, in `from`'s window. */
    const tabMenu: Parameters<typeof makeCommand>[0]["tabMenu"] = (ref, from, at) => {
      const pane = panes.get(from);
      const tab = tabNow(ref);
      if (pane === undefined || pane.window.isDestroyed() || tab === null) return;
      const here = places.inPlace(tab.place).flatMap((each) => tabNow(each) ?? []);
      const entries = tabMenuOf(tab, here, places.canReopen(), options.language.i18n());
      const menu = Menu.buildFromTemplate(
        entries.map((entry) =>
          entry.kind === "separator"
            ? { type: "separator" }
            : {
                label: menuLabel(entry.label),
                enabled: entry.enabled,
                click: () => command(entry.command, from),
              },
        ),
      );
      // In the window's coordinates, from the page's CSS pixels.
      const zoom = pane.window.webContents.getZoomFactor();
      menu.popup(
        at === null
          ? { window: pane.window }
          : { window: pane.window, x: Math.round(at.x * zoom), y: Math.round(at.y * zoom) },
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

    const command = makeCommand({
      browser,
      places,
      downloads,
      clearDownloads: () => {
        for (const [id, download] of downloads) {
          if (download.entry.state !== "progressing") downloads.delete(id);
        }
        keepDownloads();
        changed();
      },
      history,
      clearCache: () => session.fromPartition(BROWSER_PARTITION).clearCache(),
      show,
      tabMenu,
      dragged,
      dragTarget: (ref, from, index) => {
        // Only the window the tab is dragged over, which is not the one it left.
        if (dragging?.tab === ref && dragging.from !== from) dragging.index = index;
      },
      closeWindow: () => panes.get("window")?.window.close(),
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
    // A server the app no longer keeps loses the browser at once, whatever its token.
    yield* options.servers.pipe(
      Stream.runForEach((server) =>
        linkedAs !== null && linkedAs.server !== server ? unlink : Effect.void,
      ),
      Effect.forkScoped,
    );
    // A device the server no longer takes keeps none of its sign-ins: one not emptied now is
    // emptied as the browser next starts.
    const forgetSignIns = browser.forgetSignIns.pipe(
      Effect.catch((error) =>
        Effect.logError("The sign-ins of a device the server no longer takes stay for now", error),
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
          draw();
        });
        // Only the main window's page: its conversation's client knows who is on the tabs.
        ipcMain.on(IPC_CHANNELS.browserPresence, (event, raw: unknown) => {
          const decoded = decodePresence(raw);
          if (senderPlace(event) === "panel" && Option.isSome(decoded)) {
            runFork(browser.presence(decoded.value));
          }
        });
        ipcMain.handle(IPC_CHANNELS.browserSuggest, (event, raw: unknown) => {
          const decoded = decodeSuggest(raw);
          if (senderPlace(event) === null || Option.isNone(decoded)) return null;
          const shared = order.flatMap((ref) => {
            const tab = tabNow(ref);
            return tab === null || tab.private ? [] : [tab];
          });
          return encodeSuggestions(
            suggestionsFor(decoded.value.text, shared, history.visits(), browser.siteIcon),
          );
        });
        ipcMain.handle(IPC_CHANNELS.browserHistory, (event, raw: unknown) => {
          const decoded = decodeHistoryRequest(raw);
          if (senderPlace(event) === null || Option.isNone(decoded)) return null;
          return encodeHistoryPage(
            historyPage(history.visits(), decoded.value.text, decoded.value.before),
          );
        });
      }),
      () =>
        Effect.sync(() => {
          ipcMain.removeAllListeners(IPC_CHANNELS.browserLink);
          ipcMain.removeHandler(IPC_CHANNELS.browserState);
          ipcMain.removeAllListeners(IPC_CHANNELS.browserPresence);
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
        pane.placement = { bounds: null, covered: false };
        draw();
        runFork(browser.presence([]));
      }
    });
    // Nor does a page that is gone.
    options.main.webContents.on("render-process-gone", () => {
      runFork(browser.presence([]));
    });

    return browser;
  });
