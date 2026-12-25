// SPDX-License-Identifier: AGPL-3.0-or-later
// Painting a hidden tab while it is watched or driven follows T3 Code v0.1.13,
// apps/desktop/src/preview/DesktopBrowserHost.ts (`setFocusEmulation`, MIT License,
// Copyright (c) 2026 T3 Tools Inc.; see apps/desktop/NOTICE), as phase 0 measured it:
// focus emulation and background throttling off, only for as long as it is needed.
import { type DriverPage, makeDriverPage, type PageReach, securedAddress } from "@j3-bots/browser";
import { BrowserHostError, type BrowserTabRef } from "@j3-bots/contracts";
import { browserShortcutOf } from "@j3-bots/desktop-bridge/shortcuts";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import {
  type HandlerDetails,
  nativeTheme,
  type WebContents,
  type WebContentsView,
  webContents as allWebContents,
} from "electron";
import { watchClearedSites } from "./clearedSites.ts";
import { makeInputHold } from "./hold.ts";
import { asksToLeave, type Asker, type PageDialogs, watchPageDialogs } from "./pageDialogs.ts";
import { watchPageEdits } from "./pageEdits.ts";
import { appScheme, frameMayStart } from "./policy.ts";
import { type ProtectedVideoWatch, watchProtectedVideo } from "./protectedVideo.ts";
import { paramsAsSent, relayPage } from "./relay.ts";
import { type SecureFirst, watchSecureFirst } from "./secureFirst.ts";
import { restoreHistory, shownPage, type TabHistory } from "./tabHistory.ts";

/** A protocol version the debugger of Electron 44's Chromium speaks. */
const DEBUGGER_PROTOCOL = "1.3";

/**
 * How long after someone's hand on the page what the page does is still
 * theirs: a download it begins, a visit, a pop-up it opens.
 */
const LED_WINDOW_MS = 5_000;

const BLANK_URL = "about:blank";

/** What Chromium draws a page with no color of its own on. */
const PAGE_CANVAS = "#ffffff";
/** What it draws a blank page on in the dark theme. */
const DARK_CANVAS = "#121212";

/** A bot's command that has the browser itself go to a page: an address, back or forward, reload. */
const NAVIGATING = /^Page\.(?:navigate|navigateToHistoryEntry|reload)$/;

/**
 * The pointer input of the view that is someone using the page. The
 * debugger's looks the same as the person's, so it is told apart by the
 * bot's command that makes it (verified on Linux, Electron 44).
 */
const POINTING = new Set(["mouseDown", "touchStart", "gestureTap"]);

/**
 * Whether a debugger command makes a press, a touch or a tap in the view:
 * a mouse button going down makes `mouseDown`, a touch starting
 * `touchStart` and one ending `gestureTap`, a tap gesture `touchStart`
 * (verified on Linux, Electron 44). Keys and moves make none.
 */
const presses = (method: string, params: Readonly<Record<string, unknown>>) => {
  switch (method) {
    case "Input.dispatchMouseEvent":
      return params.type === "mousePressed";
    case "Input.dispatchTouchEvent":
      return params.type === "touchStart" || params.type === "touchEnd";
    case "Input.synthesizeTapGesture":
      return true;
    default:
      return false;
  }
};

/** A frame of another site joining the page, as the debugger tells it: a session of its own. */
const decodeAttached = Schema.decodeUnknownOption(
  Schema.Struct({
    sessionId: Schema.String,
    targetInfo: Schema.Struct({ type: Schema.String }),
  }),
);
const decodeDetached = Schema.decodeUnknownOption(Schema.Struct({ sessionId: Schema.String }));
/** A window a frame of the page opens, as the debugger tells it, and whether Chromium counts it as someone's doing. */
const WindowTold = Schema.Struct({
  url: Schema.String,
  userGesture: Schema.Boolean,
  windowFeatures: Schema.Array(Schema.String),
});
type WindowTold = typeof WindowTold.Type;
const decodeWindowTold = Schema.decodeUnknownOption(WindowTold);
/** The address a window with none opens at: the debugger names it as the page wrote it. */
const opensAt = (url: string) => (url === "" ? BLANK_URL : url);

/** A page that did not load: the address it was going to, and Chromium's network error. */
export interface FailedLoad {
  readonly url: string;
  readonly code: number;
  readonly error: string;
  /** Its site gave no secure connection: it waits for the person to go on to it as it is (secureFirst.ts). */
  readonly unsecured: boolean;
  /** The person typed it with no scheme, and it is tried again the same way. */
  readonly bare: boolean;
}

/** The window a page opens now, as far as the debugger tells who asked for it. */
export interface WindowAsked {
  /**
   * Whether someone led it: a click or a key, the person's or a bot's, or a
   * bot's answer to the page's dialog, each of which opens one.
   */
  readonly led: boolean;
  /** What asked for it, or `null` where that is not sure. */
  readonly by: {
    /** The debugger's session of the asking frame's process: the page's (`""`), or a frame's of another site. */
    readonly session: string;
    /** Whether the window was to know nothing of what opened it, as a link's to a new tab is. */
    readonly noopener: boolean;
  } | null;
}

/** A tab's page from before it loads anything, for what must hear its first load. */
export interface TabPage {
  readonly ref: BrowserTabRef;
  readonly private: boolean;
  readonly contents: WebContents;
  /** What its page waits for the person to answer, and whether it may be left (pageDialogs.ts). */
  readonly dialogs: PageDialogs;
  /** Whether the tab says it is under automation now. */
  readonly automated: () => boolean;
  /**
   * Whether what the page does now is the person's doing here: they used the
   * page or the tab just before, nothing of the server's acted since, and no
   * press of a bot's is on its way. A pop-up it opens comes in front of
   * them; a menu it asks for shows.
   */
  readonly personLed: () => boolean;
  /**
   * Whether what the page does now is the server's doing: an action the
   * server asked for runs, or ran just before, and the person here has not
   * used the tab since. The server's hands are a bot's tools and a person's
   * input from a viewer elsewhere, never its reading of the page. A download
   * the page begins now is the server's; a visit, the bots'.
   */
  readonly botLed: () => boolean;
  /** Who led and who asked for the window the page opens now. Asked once for each window. */
  readonly windowAsked: (asked: Pick<HandlerDetails, "url" | "disposition">) => WindowAsked;
  /** The window the page asked for opens: a bot's action that led to it says so. */
  readonly windowOpens: () => void;
  /** Whether the person used the page after a bot last drove it. */
  readonly personLatest: () => boolean;
  /**
   * Whether a visit the page begins now is the person's, not the server's: on a tab with a bot on
   * it, only one they led; on any other, all but where the server's hand was the last on it, or
   * woke it. Theirs is asked for securely first (secureFirst.ts).
   */
  readonly personVisits: () => boolean;
  /** When the person last used the page or the tab (`performance.now()`), or never (`-Infinity`). */
  readonly personUsedAt: () => number;
  /** Why its page is the browser's error page, if it is. */
  readonly failed: () => FailedLoad | null;
}

/** One tab of the desktop's browser: its view, its page, and its driver. */
export interface DesktopTab extends TabPage {
  readonly view: WebContentsView;
  readonly driver: DriverPage;
  /** Whether someone wrote in its page, or in a frame of it, or gave it a file, since it loaded (pageEdits.ts). */
  readonly edited: () => boolean;
  /** Whether its page is the answer to a form someone sent, which no one would send again (pageEdits.ts). */
  readonly sent: () => boolean;
  /** Whether its page, or a frame of it, is still sending something, as a file (pageEdits.ts). */
  readonly sending: () => boolean;
  /** Whether its page's protected video failed for this build's sake (protectedVideo.ts). */
  readonly protectedVideo: ProtectedVideoWatch;
  /** Keeps the page painting, shown or hidden, for as long as the scope lives. */
  readonly paint: Effect.Effect<void, never, Scope.Scope>;
  /** Whether something keeps the page painting now: a step of the server's, or someone watching it. */
  readonly painted: () => boolean;
  /** Keeps the page painting while `effect` runs. */
  readonly painting: <A, E, R>(
    effect: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E, Exclude<R, Scope.Scope>>;
  /**
   * Drops the person's keys and mouse on the page while `effect` runs: a bot
   * is typing a saved login into it. The debugger's key events pass, as the
   * view's own key hook never sees them, but its mouse events would not
   * (verified on Linux, Electron 44): a fill uses none.
   */
  readonly holding: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
  /** The person used the tab from the app: its address bar, back, reload. */
  readonly personUsed: () => void;
  /**
   * The page took one of the browser's shortcuts as its own, as a site's
   * own Ctrl+S: the person used the page.
   */
  readonly personKeyTaken: () => void;
  /**
   * Whether a bot is on the tab (decision 0112): while one is, its page and
   * every frame in it say they are under automation (`navigator.webdriver`),
   * as Chromium says it of a browser under remote control.
   */
  readonly automation: (automated: boolean) => Effect.Effect<void>;
  /**
   * Has the page go somewhere by `start`, as the person asked, once nothing of its own holds it
   * (pageDialogs.ts). Every navigation the app starts for them goes through here. `to`: the
   * address to show meanwhile, or `null` to leave the page's own; `bare` where they gave it with
   * no scheme. `dropped` is told where the page goes elsewhere, or closes, before that.
   */
  readonly go: (
    to: string | null,
    start: () => void,
    how?: { readonly bare?: boolean; readonly dropped?: () => void },
  ) => void;
  /**
   * Has a tab on its blank page go to its first one: the page it was given
   * to show, or the address `url`, `bare` where the person gave it with no
   * scheme. `through`: the bot's navigation there, which goes on for as long
   * as the tab does; left out, the person's, or `forServer` where the server
   * needs the page, for a bot or a viewer elsewhere. Ends
   * once a page came, to load in its own time, or failed. Answers `false`
   * when nothing came, as of a load stopped, a download or an address with
   * nothing to show, which leaves the tab on its blank page.
   */
  readonly toFirst: (to: {
    readonly url?: string | undefined;
    readonly bare?: boolean | undefined;
    readonly through?: Effect.Effect<void> | undefined;
    readonly forServer?: boolean | undefined;
  }) => Effect.Effect<boolean>;
  /**
   * Who asked for the navigation the page starts now, the person or a bot, through the app or the
   * bot's tools, or `null` for no one; forgets it, as one ask starts one.
   */
  readonly takeNavigationAsked: () => Asker | null;
}

export interface DesktopTabEvents {
  /** The person used the page in the view: a click, a key, a touch. */
  readonly personInput: () => void;
  /** What the page's protected video failed of may have changed (`protectedVideo`). */
  readonly protectedVideo: () => void;
  /** What its page asks the person may have changed (`dialogs`). */
  readonly dialogs: () => void;
  /** The site of `origin` asked, in an answer to the page, that what is kept of it be cleared. */
  readonly clearedSite: (origin: string) => void;
}

const mac = process.platform === "darwin";

const failed = (detail: string) =>
  new BrowserHostError({ reason: "page", detail: detail.slice(0, 500) });

/** The `WebContents` Electron hands a pop-up to adopt, found by its id: Electron's types leave it out. */
export const adoptable = (options: object): WebContents | undefined => {
  if (!("webContents" in options)) return undefined;
  const given = options.webContents;
  if (
    typeof given !== "object" ||
    given === null ||
    !("id" in given) ||
    typeof given.id !== "number"
  ) {
    return undefined;
  }
  return allWebContents.fromId(given.id);
};

/** Resolves once `contents` has finished its first load, or failed it, or closed. */
export const settled = (contents: WebContents) =>
  Effect.callback<void>((resume) => {
    if (!contents.isLoadingMainFrame() && contents.getURL() !== "") {
      resume(Effect.void);
      return;
    }
    const done = () => resume(Effect.void);
    contents.once("did-stop-loading", done);
    contents.once("destroyed", done);
    return Effect.sync(() => {
      contents.off("did-stop-loading", done);
      contents.off("destroyed", done);
    });
  });

/**
 * Takes `view`'s page as the tab `ref` for as long as the scope lives:
 * keeps it on the schemes a tab may show, and once its first load ends
 * attaches its debugger and connects the driver. A view of its own loads a
 * blank page here, among the pages of `history` if it has some, and goes to
 * its first by `toFirst`; a pop-up's first page, which its opener is
 * loading, is waited for, and a view of its own first waits for `pagesReady`.
 * `automated`: a bot is on it from the start, so the first page of a view of
 * its own already says it is under automation. `coming` is told of its page
 * before it loads anything.
 */
export const takeTab = (options: {
  readonly ref: BrowserTabRef;
  readonly private: boolean;
  readonly view: WebContentsView;
  readonly adopted: boolean;
  /** Its first page is the answer to a form its opener sent. */
  readonly sent: boolean;
  readonly automated: boolean;
  /** The pages it had, as a tab opened again or duplicated takes them; `null` for none. */
  readonly history: TabHistory | null;
  readonly events: DesktopTabEvents;
  /** What a view of its own waits for before its first page: protected video set up (protectedMedia.ts). */
  readonly pagesReady: Effect.Effect<void>;
  readonly coming: (page: TabPage) => Effect.Effect<void, never, Scope.Scope>;
  /** A pop-up of the person's doing, not the server's: its first page is asked for securely first. */
  readonly personsPopup: boolean;
  /** Whether the person goes on to the site `page` goes to at `url` with no secure connection. */
  readonly unsecured: (page: TabPage, url: string) => boolean;
  readonly mintId: () => string;
}): Effect.Effect<DesktopTab, BrowserHostError, Scope.Scope> =>
  Effect.gen(function* () {
    const { view, events } = options;
    const contents = view.webContents;
    // Each watch of the tab hears the debugger by itself: a set number of them, past the ten that
    // Node takes for a leak.
    contents.debugger.setMaxListeners(20);

    const guard = (event: {
      readonly url: string;
      readonly isMainFrame: boolean;
      preventDefault: () => void;
    }) => {
      if (!frameMayStart(event.url, event.isMainFrame)) event.preventDefault();
    };
    contents.on("will-navigate", guard);
    contents.on("will-frame-navigate", guard);
    contents.on("will-redirect", guard);
    // Those hold what the page starts. A navigation started from the app's
    // side (`loadURL`, as an extension's `chrome.tabs.update` has its library
    // do) passes only here, where it cannot be held: it is stopped as it
    // starts, a turn later, so its load ends failed and the page stays where
    // it was (verified on Electron 44: stopped within the event itself, the
    // load is never told it ended).
    contents.on("did-start-navigation", (details) => {
      if (frameMayStart(details.url, details.isMainFrame)) return;
      setImmediate(() => {
        if (!contents.isDestroyed()) contents.stop();
      });
    });
    contents.on("will-attach-webview", (event) => event.preventDefault());

    const holding = makeInputHold((drop) => {
      contents.on("before-input-event", drop);
      contents.on("before-mouse-event", drop);
    });

    // Whose hand was on the page last: the server's, through the driver, or the person's.
    let botAt = Number.NEGATIVE_INFINITY;
    /** The server's actions running on the page now. */
    let acting = 0;
    let personAt = Number.NEGATIVE_INFINITY;
    /** The server has the tab, with no hand on its page yet: it woke it, or a page it led opened it. */
    let serversOwn = options.adopted && !options.personsPopup;
    /** Who asked for a navigation not started yet: the person, or a bot. */
    let navigationAsked: Asker | null = null;
    const takeNavigationAsked = () => {
      const asked = navigationAsked;
      navigationAsked = null;
      return asked;
    };
    const dialogs = yield* watchPageDialogs(contents, {
      changed: events.dialogs,
      opensApp: (url) => appScheme(url) !== null,
      askNavigation: (by) => {
        navigationAsked = by;
      },
      navigationAsked: () => navigationAsked,
      takeNavigationAsked,
      mintId: options.mintId,
    });
    const personUsing = () => {
      personAt = performance.now();
      dialogs.used();
      events.personInput();
    };
    // A key is the person's when it comes through the view's own key hook,
    // which the debugger's keys never pass (verified on Linux, Electron 44).
    // Told once every listener of the hook has had it: one the hold above
    // stopped never reached the page. One of the browser's shortcuts is the
    // person using the browser, not the page, whether the page hears it
    // first or not: it counts only once the page takes it as its own
    // (`personKeyTaken`, from pageKeys.ts).
    contents.on("before-input-event", (event, input) => {
      if (input.type !== "keyDown") return;
      const pressed = {
        key: input.key,
        code: input.code,
        ctrl: input.control,
        meta: input.meta,
        shift: input.shift,
        alt: input.alt,
      };
      if (
        browserShortcutOf(pressed, {
          mac,
          loading: contents.isLoading() || dialogs.heading() !== null,
        }) !== null
      )
        return;
      queueMicrotask(() => {
        if (!event.defaultPrevented) personUsing();
      });
    });
    // A press, a touch or a tap is the bot's while a command of its that
    // makes one is on its way: the debugger hands the view the event before
    // it answers the command (verified on Linux, Electron 44). Counted from
    // before the command goes, as a press may reach the view while it is sent.
    let pressesInFlight = 0;
    contents.on("input-event", (_event, input) => {
      if (pressesInFlight === 0 && POINTING.has(input.type)) personUsing();
    });

    let secureFirst: SecureFirst | null = null;
    let failedLoad: FailedLoad | null = null;
    contents.on("did-start-navigation", (details) => {
      if (details.isMainFrame && !details.isSameDocument && !asksToLeave(details.url))
        failedLoad = null;
    });
    contents.on("did-fail-load", (_event, code, error, url, isMainFrame) => {
      // -3: cut short by another navigation, or stopped; not a failure to show.
      if (isMainFrame && code !== -3 && !asksToLeave(url))
        failedLoad = {
          url,
          code,
          error,
          unsecured: secureFirst?.unsecured(url) ?? false,
          bare: secureFirst?.bare(url) ?? false,
        };
    });
    let automated = options.automated;
    /** The window each of the page's processes opens now, as its session told it. */
    const opens = new Map<
      string,
      {
        readonly url: string;
        readonly noopener: boolean;
        /** Someone's click or key led it, and led no other window yet. */
        led: boolean;
      }
    >();
    /**
     * Keeps the window `session` told of until it is asked about, or its process answers a command:
     * it waits on the ask, so its answer comes after it. A frame that may open none, as an ad's in
     * a sandbox, tells of one that is never asked about (**verified** on Linux, Electron 44), which
     * would be taken for the next one at that address, a click's too.
     */
    const windowTold = (session: string, { url, userGesture, windowFeatures }: WindowTold) => {
      const told = {
        url: opensAt(url),
        noopener: windowFeatures.includes("noopener"),
        led: userGesture,
      };
      opens.set(session, told);
      const over = () => {
        if (opens.get(session) === told) opens.delete(session);
      };
      contents.debugger
        .sendCommand("Runtime.getIsolateId", {}, session === "" ? undefined : session)
        .then(over, over);
    };
    /**
     * A bot answers the page's dialog, whose script goes on: a window it opens then is of the
     * answer. Chromium counts it as no one's where the click that led to the dialog is more than
     * 5 s old, as a bot's answer often is (**verified** on Linux, Electron 44).
     */
    let answering = false;
    contents.on("did-navigate", () => {
      answering = false;
    });
    /** What the driver has told of each window that opens. */
    const windowListeners = new Set<() => void>();
    // Not while a press of the bot's is on its way: the press, and what it opens, is the bot's.
    const personLed = () =>
      pressesInFlight === 0 && personAt > botAt && performance.now() - personAt <= LED_WINDOW_MS;
    const botLed = () =>
      botAt > personAt && (acting > 0 || performance.now() - botAt <= LED_WINDOW_MS);
    const tabPage: TabPage = {
      ref: options.ref,
      private: options.private,
      contents,
      dialogs,
      automated: () => automated,
      personLed,
      botLed,
      windowAsked: ({ url, disposition }) => {
        const told = [...opens].filter(([, each]) => each.url === opensAt(url));
        const [first, another] = told;
        // The debugger tells of it before the window is asked for (**verified** on Linux, Electron
        // 44), but for a link opened with the middle button or Ctrl, which opens through the
        // browser, and before it is attached, on a pop-up's first page. Such a link opens behind
        // only while a real press of either is handled: a script's opens in front (**verified**).
        if (first === undefined)
          return {
            led: disposition === "background-tab" || personLed() || botLed(),
            by: null,
          };
        // One answer leads one window, as one click does.
        const answered = answering;
        answering = false;
        // Two processes that open the same address at once: this window may be either's, and what
        // one does by itself does not take the click from the other.
        if (another !== undefined) {
          const clicked = told.find(([, each]) => each.led)?.[1];
          if (clicked !== undefined) clicked.led = false;
          return { led: answered || clicked !== undefined, by: null };
        }
        const [session, { led, noopener }] = first;
        opens.delete(session);
        return { led: answered || led, by: { session, noopener } };
      },
      windowOpens: () => {
        for (const listener of windowListeners) listener();
      },
      personLatest: () => personAt > botAt,
      personVisits: () =>
        automated
          ? personLed()
          : personAt > botAt || (botAt === Number.NEGATIVE_INFINITY && !serversOwn),
      personUsedAt: () => personAt,
      failed: () => failedLoad,
    };
    yield* options.coming(tabPage);

    // A pop-up's first page comes before its debugger can be attached, which asks for a plain page
    // securely first: such a one is held, and so is one it is sent on to, and gone to once it is.
    // Held, it has sent nothing there (**verified** on Linux, Electron 44).
    let firstHeld: string | null = null;
    /** The page held is gone to. */
    let toHeld = false;
    const holdFirst = (
      event: Electron.Event<
        Electron.WebContentsWillNavigateEventParams | Electron.WebContentsWillRedirectEventParams
      >,
    ) => {
      if (event.defaultPrevented || !event.isMainFrame) return;
      if (securedAddress(event.url) === null) return;
      if (options.unsecured(tabPage, event.url)) return;
      event.preventDefault();
      firstHeld = event.url;
    };
    if (options.adopted && options.personsPopup && !options.sent) {
      contents.on("will-navigate", holdFirst);
      contents.on("will-redirect", holdFirst);
    }
    /** Has the pop-up's page go to `url` by itself, which keeps the page that opened it. */
    const replaceWith = (url: string) =>
      contents.mainFrame
        .executeJavaScript(`location.replace(${JSON.stringify(url)});0`)
        .catch(() => undefined);

    // A tab of its own loads its blank page first, or the pages it had; a pop-up, the address
    // its opener gave. Chromium takes a tab's pages only before it has loaded any.
    const { history } = options;
    if (!options.adopted) yield* options.pagesReady;
    const restored = options.adopted || history === null ? null : restoreHistory(contents, history);
    if (!options.adopted && restored === null) {
      yield* Effect.tryPromise({
        try: () => contents.loadURL(BLANK_URL),
        catch: (cause) => failed(`The tab did not open: ${String(cause)}`),
      });
    }
    /** The tab goes to the page it was given to show. */
    let toOwn = false;
    if (restored === null) {
      yield* settled(contents);
      if (contents.isDestroyed()) return yield* failed("The tab closed before its page came.");
      // The driver needs a page to be there.
      if (firstHeld !== null && contents.getURL() === "")
        yield* Effect.all([settled(contents), Effect.promise(() => replaceWith(BLANK_URL))], {
          concurrency: "unbounded",
        });
    } else {
      yield* Effect.promise(() => restored.ready);
      const arrived = () => {
        contents.off("did-navigate", arrived);
        contents.off("did-fail-load", failing);
        restored.arrived(toOwn);
      };
      const failing = (
        _event: Electron.Event,
        code: number,
        _error: string,
        url: string,
        isMainFrame: boolean,
      ) => {
        if (isMainFrame && code !== -3 && !asksToLeave(url)) arrived();
      };
      contents.on("did-navigate", arrived);
      contents.on("did-fail-load", failing);
    }
    // Attached only now: a debugger attached before a view's first load
    // leaves it drawing no frames at all (verified on Electron 44).
    yield* Effect.acquireRelease(
      Effect.try({
        try: () => {
          if (!contents.debugger.isAttached()) contents.debugger.attach(DEBUGGER_PROTOCOL);
        },
        catch: (cause) => failed(`The page's debugger did not attach: ${String(cause)}`),
      }),
      // Let go before the app quits: a debugger left attached can hold the process up.
      () =>
        Effect.sync(() => {
          if (!contents.isDestroyed() && contents.debugger.isAttached()) contents.debugger.detach();
        }),
    );
    // Under automation while a bot is on the tab. The page's setting holds
    // across its navigations, but a frame of another site runs in a process
    // of its own, which only its own session reaches (verified on Linux,
    // Electron 44): each is told as it joins, before the driver lets it run,
    // as this hears the debugger before the relay does. Not awaited, as the
    // painting is not: the commands after it still reach the page after it.
    const frames = new Set<string>();
    const tell = (sessionId?: string) =>
      void contents.debugger
        .sendCommand("Emulation.setAutomationOverride", { enabled: automated }, sessionId)
        .catch(() => undefined);
    contents.debugger.on("message", (_event, method, params, sessionId) => {
      if (method === "Page.windowOpen") {
        const told = decodeWindowTold(params);
        if (Option.isSome(told)) windowTold(sessionId, told.value);
      } else if (method === "Target.attachedToTarget") {
        const attached = decodeAttached(params);
        if (Option.isNone(attached) || attached.value.targetInfo.type !== "iframe") return;
        frames.add(attached.value.sessionId);
        if (automated) tell(attached.value.sessionId);
      } else if (method === "Target.detachedFromTarget") {
        const detached = decodeDetached(params);
        if (Option.isNone(detached)) return;
        frames.delete(detached.value.sessionId);
        opens.delete(detached.value.sessionId);
      }
    });
    if (automated) tell();
    const automation = (on: boolean) =>
      Effect.sync(() => {
        if (on === automated || contents.isDestroyed()) return;
        automated = on;
        tell();
        for (const frame of frames) tell(frame);
      });

    /**
     * The watches' bindings, the driver's passkeys' and protected video's: the page's debugger
     * is shared with Playwright, which must not hear their calls.
     */
    const ownBindings = new Set<string>();
    const relayed = yield* relayPage(contents, {
      ownBinding: (name) => ownBindings.has(name),
      acting: () => acting > 0,
      ownDialog: dialogs.speaksUnseen,
      through: (method, send) =>
        NAVIGATING.test(method)
          ? new Promise((resolve, reject) => {
              dialogs.go(
                "bot",
                null,
                () => void send().then(resolve, reject),
                () => reject(new Error("The page was taken elsewhere first.")),
              );
            })
          : send(),
      sending: (method, params) => {
        if (!presses(method, params)) return () => undefined;
        pressesInFlight += 1;
        return () => {
          pressesInFlight -= 1;
        };
      },
    }).pipe(Effect.mapError((error) => failed(error.detail)));
    // The page's documents, and those of each frame of another site, as the
    // watches reach them (the driver's passkeys, protected video), through
    // the page's own debugger: the relay reaches only the page. A watch sets
    // a frame that joins up in the same turn as it hears of it, so before
    // the driver's Playwright, behind the relay's socket, lets it run.
    const reach: PageReach = {
      send: (session, command) =>
        contents.debugger.sendCommand(
          command.method,
          paramsAsSent(command.method, command.params),
          session === "" ? undefined : session,
        ),
      listen: (listener) => {
        const heard = (
          _event: Electron.Event,
          method: string,
          params: unknown,
          sessionId: string,
        ) => {
          if (method === "Target.attachedToTarget") {
            const attached = decodeAttached(params);
            if (Option.isSome(attached) && attached.value.targetInfo.type === "iframe")
              listener.joined(attached.value.sessionId);
          } else if (method === "Target.detachedFromTarget") {
            const detached = decodeDetached(params);
            if (Option.isSome(detached)) listener.left(detached.value.sessionId);
          } else listener.event(sessionId, method, params);
        };
        contents.debugger.on("message", heard);
        for (const frame of frames) listener.joined(frame);
        return () => {
          if (!contents.isDestroyed()) contents.debugger.off("message", heard);
        };
      },
      // The driver's Playwright lets each frame run.
      release: () => undefined,
      bound: (binding) => {
        ownBindings.add(binding);
      },
    };
    secureFirst = yield* watchSecureFirst({
      contents,
      mainFrame: relayed.mainFrame,
      dialogs,
      persons: () => toHeld || tabPage.personVisits(),
      allowed: (url) => options.unsecured(tabPage, url),
    });
    contents.off("will-navigate", holdFirst);
    contents.off("will-redirect", holdFirst);
    // A pop-up's page may have failed before the driver could hear of it.
    const failedFirst = tabPage.failed();
    const driving = yield* makeDriverPage({
      tab: options.ref,
      page: relayed.page,
      cdp: relayed.cdp,
      // The person at this computer answers with their key, or cancels.
      passkeys: { mode: "wait", reach },
      leaving: dialogs.leaving,
      windowOpens: (listener) => {
        windowListeners.add(listener);
        return () => windowListeners.delete(listener);
      },
      loadError:
        failedFirst === null
          ? null
          : { url: failedFirst.url, code: failedFirst.code, description: failedFirst.error },
    });
    const edits = yield* watchPageEdits({
      contents,
      reach,
      sent: options.sent,
      dropped: () => dialogs.used(),
    });
    yield* watchClearedSites({ reach, cleared: events.clearedSite });
    // Not while a bot is on the tab: a bot's tab gets no offer of another browser.
    const protectedVideo = yield* watchProtectedVideo({
      reach,
      counts: () => !automated,
      changed: events.protectedVideo,
    });
    dialogs.mainFrame(relayed.mainFrame);
    // The server's hand on the page, from before its action until after it: the driver's own
    // reading of the page, its state, a snapshot or a picture, is no hand on it.
    // The person's use of the tab while it ran stays theirs: its end takes nothing back from them.
    const byServer = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      Effect.acquireUseRelease(
        Effect.sync(() => {
          acting += 1;
          botAt = performance.now();
          return botAt;
        }),
        () => effect,
        (began) =>
          Effect.sync(() => {
            acting -= 1;
            if (personAt < began) botAt = performance.now();
          }),
      );
    /** The server's hand on what the page holds, which may then be work not saved. */
    const using = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      byServer(
        Effect.andThen(
          Effect.sync(() => dialogs.used()),
          effect,
        ),
      );
    const driver: DriverPage = {
      ...driving,
      act: (action, pointer) => using(driving.act(action, pointer)),
      evaluate: (input) => using(driving.evaluate(input)),
      navigate: (to, navigation) =>
        Effect.suspend(() =>
          dialogs.askedToClose()
            ? Effect.fail(
                new BrowserHostError({
                  reason: "refused",
                  detail: "Your user is being asked whether to close this tab: it stays as it is.",
                }),
              )
            : byServer(driving.navigate(to, navigation)),
        ),
      answerDialog: (accept, promptText) =>
        byServer(
          Effect.acquireUseRelease(
            Effect.sync(() => {
              // A page that is left opens none, and the one that comes was not answered.
              answering = !dialogs.leaving.waits();
            }),
            () => driving.answerDialog(accept, promptText),
            () =>
              Effect.sync(() => {
                answering = false;
              }),
          ),
        ),
      input: (input) => using(driving.input(input)),
      fill: (request) => using(driving.fill(request)),
      fillForm: (request) => using(driving.fillForm(request)),
    };

    let painters = 0;
    // Not awaited: a page held by a dialog answers no command until the
    // dialog closes, and an action that opened one must still end.
    const paintOn = (on: boolean) =>
      Effect.sync(() => {
        if (contents.isDestroyed()) return;
        contents.setBackgroundThrottling(!on);
        contents.debugger
          .sendCommand("Emulation.setFocusEmulationEnabled", { enabled: on })
          .catch(() => undefined);
      });
    const paint = Effect.acquireRelease(
      Effect.suspend(() => (++painters === 1 ? paintOn(true) : Effect.void)),
      () => Effect.suspend(() => (--painters === 0 ? paintOn(false) : Effect.void)),
    );
    const painting = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      Effect.scoped(Effect.andThen(paint, effect));

    const shown = history === null ? undefined : shownPage(history);
    const scope = yield* Effect.scope;
    /** Ends as a page comes. */
    const navigated = Effect.callback<true>((resume) => {
      const came = () => resume(Effect.succeed(true));
      contents.once("did-navigate", came);
      return Effect.sync(() => contents.off("did-navigate", came));
    });
    /** Ends once the load `start` begins is over, or the page gone: whether it failed, which shows. */
    const loadOver = (start: () => void) =>
      Effect.callback<boolean>((resume) => {
        const gone = () => resume(Effect.succeed(false));
        const stopped = () => {
          if (!contents.isLoading() && secureFirst?.turning() !== true)
            resume(Effect.succeed(failedLoad !== null));
        };
        contents.on("did-stop-loading", stopped);
        contents.once("render-process-gone", gone);
        contents.once("destroyed", gone);
        start();
        return Effect.sync(() => {
          contents.off("did-stop-loading", stopped);
          contents.off("render-process-gone", gone);
          contents.off("destroyed", gone);
        });
      });
    // In the dark theme, a page loaded from the tab's blank one shows the dark of that one until
    // it draws. One gone back to, as a tab woken or opened again is, gets a view of its own, which
    // Electron makes white as the page comes (verified on Linux, Electron 44): it is given the same
    // dark, until its first frame. No answer means the page went before it drew one.
    const darkUntilDrawn = Effect.gen(function* () {
      view.setBackgroundColor(DARK_CANVAS);
      const drawn = Effect.promise(() =>
        contents.debugger
          .sendCommand("Runtime.evaluate", {
            expression:
              "new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(() => drawn())))",
            awaitPromise: true,
          })
          .catch(() => undefined),
      );
      yield* Effect.forkIn(
        Effect.andThen(
          drawn,
          Effect.sync(() => {
            if (!contents.isDestroyed()) view.setBackgroundColor(PAGE_CANVAS);
          }),
        ),
        scope,
      );
    });
    const toFirst: DesktopTab["toFirst"] = Effect.fn("DesktopTab.toFirst")(function* ({
      url,
      bare = false,
      through,
      forServer = false,
    }) {
      if (forServer) serversOwn = true;
      if (firstHeld !== null) {
        const first = firstHeld;
        firstHeld = null;
        toHeld = true;
        const came = yield* Effect.raceFirst(
          navigated,
          loadOver(() => void replaceWith(first)),
        );
        toHeld = false;
        // The blank page it was held on is none of the person's to go back to.
        const { navigationHistory } = contents;
        if (
          navigationHistory.length() > 1 &&
          navigationHistory.getEntryAtIndex(0).url === BLANK_URL
        )
          navigationHistory.removeEntryAtIndex(0);
        return came;
      }
      const to = url ?? shown?.url;
      if (to === undefined || to === BLANK_URL) {
        if (url !== undefined) restored?.staysBlank();
        return true;
      }
      toOwn = url === undefined;
      const load = () => void contents.loadURL(to).catch(() => undefined);
      // Pages Chromium would not take back open as the one shown alone.
      const start = toOwn ? (restored?.toShown ?? load) : load;
      const over =
        through === undefined
          ? // The pages of a tab a bot is on, as it wakes, are asked for as that bot's.
            loadOver(() =>
              dialogs.go(
                toOwn && !tabPage.personVisits() ? "bot" : bare ? "typed" : "person",
                to,
                start,
              ),
            )
          : Effect.gen(function* () {
              // The bot hears what came of it first, as its tab may be let go for it.
              yield* Fiber.await(yield* Effect.forkIn(through, scope));
              // It may have waited long enough, with the page still on its way.
              return !contents.isDestroyed() && (dialogs.heading() !== null || contents.isLoading())
                ? yield* loadOver(() => undefined)
                : failedLoad !== null;
            });
      const came = yield* Effect.raceFirst(navigated, over);
      if (came && toOwn && restored !== null && nativeTheme.shouldUseDarkColors)
        yield* darkUntilDrawn;
      toOwn = false;
      // What was asked for has begun: the page's own next navigation is no one's asking.
      takeNavigationAsked();
      return came;
    });

    return {
      ...tabPage,
      toFirst,
      view,
      driver,
      ...edits,
      protectedVideo,
      paint,
      painted: () => painters > 0,
      painting,
      holding,
      personUsed: () => {
        personAt = performance.now();
      },
      personKeyTaken: personUsing,
      automation,
      go: (to, start, how) =>
        dialogs.go(how?.bare === true ? "typed" : "person", to, start, how?.dropped),
      takeNavigationAsked,
    };
  });
