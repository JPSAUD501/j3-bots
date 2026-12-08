// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserCookie, BrowserCookieKey } from "@j3-bots/contracts";
import {
  type ChromeCookie,
  type ChromeCookieRemove,
  type ChromeCookieSet,
  fromChrome,
  keyOf,
  keyText,
  toChromeRemove,
  toChromeSet,
} from "./cookies.ts";
import { type BookmarksApi, linkedBookmarksOf, writeBookmarks } from "./bookmarks.ts";
import {
  type HistoryApi,
  type HistoryQueue,
  NOTHING_QUEUED,
  queueForgotten,
  queueTold,
  queueVisited,
  readHistory,
} from "./history.ts";
import {
  type AppMessage,
  decodeAppMessage,
  type ExtensionMessage,
  LINK_PROTOCOL_VERSION,
  type LinkedBrowser,
  type LinkSync,
  MAX_PROFILE_NAME,
  NO_SYNC,
  partsOf,
} from "./protocol.ts";
import type { LinkState, LinkView } from "./popupRequest.ts";
import { originsOf, siteOfHost, siteOfOrigin } from "./sites.ts";

// The extension's side of the link (decision 0141), over the browser's APIs
// it is given, so a test gives fakes. It shares the cookies of the sites the
// person chose, and only theirs, with the J3 Bots desktop app on this
// computer, over native messaging:
//
// - It answers the app's reads and writes, and tells it what its sites
//   change, as they change, but for its own writes coming back.
// - It names its store as the sign-ins do (`cookieStore`): a store is kept
//   for as long as a marker cookie it set for each shared site stays, and a
//   new one is named once one goes, as when the person clears the browser's
//   cookies. The marker is set at a path of its own that no page has, and so
//   is never sent to the site; it is never reported.
// - It names each run of the browser (`browserRun`) in session storage,
//   which the browser empties as it starts.
// - An Unlink the app did not hear, closed or not answering, is kept and
//   told to the app as soon as it is reached again (`unheard`), so the app
//   does not keep a link no browser holds.
// - When the person keeps them in step (decision 0171), it tells the app its
//   bookmarks once linked and after each change, gathered, and makes the
//   server's changes to them; and it brings its history to the app: the
//   whole of it as the person turns it on and as the browser starts, then
//   each page visited or removed, gathered, and kept in a queue while the
//   app is not reached. Bookmarks need no queue: the server brings both
//   sides together from what they agreed on last.

/** The marker cookie's name. */
export const MARKER_NAME = "j3-link-store";

/** How long a site's changes gather before they go: a clear's removals come together. */
export const GATHER_MS = 1_000;

/** How long a write of the app's own is waited for, to leave it out of what the extension reports. */
const OWN_WRITE_MS = 10_000;

/** How long a marker lasts: Chrome keeps none past 400 days. */
const MARKER_DAYS = 400;

/** How long an Unlink waits for the app to answer before it closes the connection. */
const UNLINK_ANSWER_MS = 2_000;

/** How long visits gather before they go: long enough for a page to settle on its title. */
const HISTORY_GATHER_MS = 10_000;

/** What the extension keeps across starts. */
export interface Saved {
  /** The link, minted as the extension first reaches the app, and again after an Unlink. */
  readonly link?: string | undefined;
  readonly cookieStore?: string | undefined;
  /** The sites shared, each a registrable domain. */
  readonly sites: ReadonlyArray<string>;
  /** The path segment the markers are set at. */
  readonly marker?: string | undefined;
  /** The sites a marker was set for, under `cookieStore`. */
  readonly marked: ReadonlyArray<string>;
  /**
   * Why it does not reach the app until the person asks it to link: they
   * pressed Unlink, said no in the app, or the app speaks another protocol.
   */
  readonly stopped?: Stopped | undefined;
  /** An Unlink the app has not heard yet: the link, and the sites it shared. */
  readonly unheard?: Unheard | undefined;
  /** What the person keeps in step besides the sites: nothing when absent. */
  readonly sync?: LinkSync | undefined;
  /** The name the person gave this profile, as J3 Bots shows it. */
  readonly name?: string | undefined;
}

/** A link the person unlinked while the app did not hear it. */
interface Unheard {
  readonly link: string;
  readonly sites: ReadonlyArray<string>;
}

/** Why the extension stopped reaching the app. */
type Stopped = "unlinked" | "declined" | "otherProtocol";

export const NOTHING_SAVED: Saved = { sites: [], marked: [] };

/** A connection to the app's native messaging host. */
interface Port {
  readonly post: (message: ExtensionMessage) => void;
  readonly disconnect: () => void;
}

/** What the link takes of the browser. */
export interface LinkBrowser {
  readonly kind: LinkedBrowser;
  readonly version: string;
  readonly extensionVersion: string;
  readonly cookies: {
    /** Every cookie of `domain` and its subdomains, partitioned ones too. */
    readonly getAll: (domain: string) => Promise<ReadonlyArray<ChromeCookie>>;
    readonly set: (details: ChromeCookieSet) => Promise<void>;
    readonly remove: (details: ChromeCookieRemove) => Promise<void>;
  };
  readonly permissions: {
    readonly contains: (origins: ReadonlyArray<string>) => Promise<boolean>;
    readonly remove: (origins: ReadonlyArray<string>) => Promise<void>;
  };
  readonly saved: {
    readonly read: () => Promise<Saved>;
    readonly write: (saved: Saved) => Promise<void>;
  };
  readonly bookmarks: BookmarksApi;
  readonly history: HistoryApi;
  /** The history's changes the app has yet to hear. */
  readonly historyQueue: {
    readonly read: () => Promise<HistoryQueue>;
    readonly write: (queue: HistoryQueue) => Promise<void>;
  };
  /** The run of the browser, kept for as long as it runs. */
  readonly run: {
    readonly read: () => Promise<string | undefined>;
    readonly write: (run: string) => Promise<void>;
  };
  /**
   * Opens a connection to the app's host. `received` hears each message;
   * `ended` hears once that it ended: `noHost` when the browser found no
   * host for the extension, as before the app set this browser up.
   */
  readonly connect: (handlers: {
    readonly received: (message: unknown) => void;
    readonly ended: (why: "noHost" | "ended") => void;
  }) => Port;
  /** A new random id, of at least 128 bits. */
  readonly mint: () => string;
  readonly now: () => number;
  readonly later: (ms: number, run: () => void) => { readonly cancel: () => void };
  /** Asks to be started again later, to reach the app again, as the browser's alarm does. */
  readonly retryLater: () => void;
}

export interface Link {
  /** Starts the link: as the browser starts, as the extension is loaded, and on each retry. */
  readonly start: () => Promise<void>;
  /** A cookie changed in the browser, as `chrome.cookies.onChanged` tells it. */
  readonly cookieChanged: (change: {
    readonly cookie: ChromeCookie;
    readonly removed: boolean;
    readonly cause: string;
  }) => void;
  /** The browser took access to these origins away, as the person may in its own settings. */
  readonly accessRemoved: (origins: ReadonlyArray<string>) => Promise<void>;
  readonly view: () => Promise<LinkView>;
  /** Shares `site`, once the person gave access to it. */
  readonly share: (site: string) => Promise<void>;
  readonly unshare: (site: string) => Promise<void>;
  /** The person pressed Unlink. */
  readonly unlink: () => Promise<void>;
  /** The person asked to link again, after an Unlink or a no. */
  readonly relink: () => Promise<void>;
  /** The browser's bookmarks changed, as `chrome.bookmarks` tells it. */
  readonly bookmarksChanged: () => void;
  /** The browser visited `url`, as `chrome.history.onVisited` tells it. */
  readonly visited: (url: string) => void;
  /** The browser removed pages from its history, or all of it. */
  readonly visitsRemoved: (removed: {
    readonly allHistory: boolean;
    readonly urls: ReadonlyArray<string>;
  }) => void;
  /** The person turned keeping the bookmarks or the history in step on or off. */
  readonly setSync: (wanted: {
    readonly bookmarks?: boolean | undefined;
    readonly history?: boolean | undefined;
  }) => Promise<void>;
  /** The person named this profile. */
  readonly rename: (name: string) => Promise<void>;
}

/** One thing at a time, in order: each of `run` waits for the one before. */
const makeTurns = () => {
  let queue: Promise<unknown> = Promise.resolve();
  return <A>(run: () => Promise<A>): Promise<A> => {
    const next = queue.then(run, run);
    queue = next.catch(() => undefined);
    return next;
  };
};

/**
 * Whether `cookie` is of `sites`: its own domain's site, and for a
 * partitioned one the site it is partitioned under too.
 */
const isOf = (sites: ReadonlyArray<string>, cookie: BrowserCookieKey) => {
  const own = siteOfHost(cookie.domain);
  if (own === undefined || !sites.includes(own)) return false;
  if (cookie.partition === undefined) return true;
  const top = siteOfOrigin(cookie.partition.topLevelSite);
  return top !== undefined && sites.includes(top);
};

export const makeLink = (browser: LinkBrowser): Link => {
  let port: Port | undefined;
  let state: LinkState = "connecting";
  /** Writes of the app's own, by key, with the value set (or none for a removal) and until when. */
  const ownWrites = new Map<
    string,
    { readonly value: string | undefined; readonly until: number }
  >();
  /** Changes gathering, by key: the cookie set, or the key removed. */
  const gathering = new Map<string, BrowserCookie | BrowserCookieKey>();
  let gather: { readonly cancel: () => void } | undefined;
  let unlinkAnswered: (() => void) | undefined;
  /** The bookmarks as last told on this connection, as JSON: the same again is not told. */
  let toldBookmarks: string | undefined;
  /** Whether the bookmarks kept in step are more than the link keeps. */
  let tooManyBookmarks = false;
  let bookmarksGather: { readonly cancel: () => void } | undefined;
  let historyGather: { readonly cancel: () => void } | undefined;
  /** Whether this connection heard it is linked, and told what waited. */
  let toldLinked = false;

  /** One thing at a time: what the saved state holds is read and written in order. */
  const inTurn = makeTurns();
  /** The bookmarks' reads and writes, in order, apart from the cookies'. */
  const bookmarksTurn = makeTurns();
  /** The history's queue and reads, in order. */
  const historyTurn = makeTurns();

  const isMarker = (saved: Saved, cookie: BrowserCookieKey) =>
    cookie.name === MARKER_NAME && saved.marker !== undefined && cookie.path === `/${saved.marker}`;

  const markerOf = (saved: Saved, site: string, store: string): BrowserCookie | undefined =>
    saved.marker === undefined
      ? undefined
      : {
          name: MARKER_NAME,
          value: store,
          domain: site,
          hostOnly: false,
          path: `/${saved.marker}`,
          secure: true,
          httpOnly: true,
          sameSite: "strict",
          expires: Math.floor(browser.now() / 1000) + MARKER_DAYS * 24 * 60 * 60,
        };

  /** The marker of `site`, as the browser holds it now. */
  const heldMarker = async (saved: Saved, site: string) => {
    const all = await browser.cookies.getAll(site);
    return all
      .map(fromChrome)
      .find((cookie) => cookie !== undefined && isMarker(saved, cookie) && cookie.domain === site);
  };

  const send = (message: ExtensionMessage) => port?.post(message);

  /** The shared sites' cookies, but the markers. */
  const readShared = async (saved: Saved): Promise<Array<BrowserCookie>> => {
    const found = new Map<string, BrowserCookie>();
    for (const site of saved.sites) {
      for (const raw of await browser.cookies.getAll(site)) {
        const cookie = fromChrome(raw);
        if (cookie === undefined || isMarker(saved, cookie) || !isOf(saved.sites, cookie)) continue;
        found.set(keyText(cookie), cookie);
      }
    }
    return [...found.values()];
  };

  /** The sites the browser still gives access to: one taken away in its settings is not shared. */
  const withAccess = async (saved: Saved): Promise<Saved> => {
    const kept: Array<string> = [];
    for (const site of saved.sites)
      if (await browser.permissions.contains(originsOf(site))) kept.push(site);
    if (kept.length === saved.sites.length) return saved;
    const next = { ...saved, sites: kept, marked: saved.marked.filter((s) => kept.includes(s)) };
    await browser.saved.write(next);
    send({ _tag: "scopeChanged", scope: kept });
    return next;
  };

  /** Sets the markers of `sites` under `store`. */
  const mark = async (saved: Saved, sites: ReadonlyArray<string>, store: string) => {
    for (const site of sites) {
      const marker = markerOf(saved, site, store);
      if (marker !== undefined) await browser.cookies.set(toChromeSet(marker));
    }
  };

  /** Starts a new store: its markers are set again, and the app hears a new hello. */
  const newStore = (): Promise<void> =>
    inTurn(async () => {
      const saved = await browser.saved.read();
      if (saved.stopped !== undefined) return;
      // What gathered is the clear's own doing: the new store is agreed whole.
      gather?.cancel();
      gather = undefined;
      gathering.clear();
      const cookieStore = browser.mint();
      await browser.saved.write({ ...saved, cookieStore, marked: saved.sites });
      await mark(saved, saved.sites, cookieStore);
      port?.disconnect();
      port = undefined;
    }).then(() => start());

  const flush = () => {
    gather = undefined;
    if (gathering.size === 0) return;
    const set: Array<BrowserCookie> = [];
    const removed: Array<BrowserCookieKey> = [];
    for (const change of gathering.values())
      if ("value" in change) set.push(change);
      else removed.push(change);
    gathering.clear();
    for (const part of partsOf({ set, removed })) send({ _tag: "cookiesChanged", changes: part });
  };

  const cookieChanged: Link["cookieChanged"] = ({ cookie: raw, removed, cause }) => {
    // The other half of a replacement: its setting follows.
    if (removed && cause === "overwrite") return;
    const cookie = fromChrome(raw);
    if (cookie === undefined) return;
    void inTurn(async () => {
      const saved = await browser.saved.read();
      if (saved.stopped !== undefined || !isOf(saved.sites, cookie)) return;
      if (isMarker(saved, cookie)) {
        // Unconnected, the next start finds the marker gone itself.
        if (removed && cookie.value === saved.cookieStore && port !== undefined) void newStore();
        return;
      }
      const key = keyText(cookie);
      const own = ownWrites.get(key);
      if (own !== undefined) {
        if (own.until >= browser.now() && own.value === (removed ? undefined : cookie.value)) {
          ownWrites.delete(key);
          return;
        }
        ownWrites.delete(key);
      }
      gathering.set(key, removed ? keyOf(cookie) : cookie);
      gather ??= browser.later(GATHER_MS, flush);
    });
  };

  /** Runs the app's call `call`, and tells the app at once when the browser fails it. */
  const answerCall = async (call: number, run: () => Promise<void>) => {
    try {
      await run();
    } catch {
      send({ _tag: "failed", call });
    }
  };

  const answer = (message: AppMessage) =>
    inTurn(async () => {
      switch (message._tag) {
        case "status":
          state = message.status;
          if (message.status === "declined" || message.status === "otherProtocol") {
            await browser.saved.write({ ...(await browser.saved.read()), stopped: message.status });
            port?.disconnect();
            port = undefined;
          }
          if ((message.status === "linked" || message.status === "waiting") && !toldLinked) {
            toldLinked = true;
            void tellBookmarks();
            void tellHistory();
          }
          return;
        case "readCookies":
          return answerCall(message.call, async () => {
            const saved = await withAccess(await browser.saved.read());
            // In parts, each with the sites it was read under: one taken away
            // during the read is left out of both.
            const parts = partsOf({ set: await readShared(saved), removed: [] });
            parts.forEach(({ set }, at) =>
              send({
                _tag: "cookies",
                call: message.call,
                cookies: set,
                scope: saved.sites,
                last: at === parts.length - 1,
              }),
            );
          });
        case "writeCookies":
          return answerCall(message.call, async () => {
            const saved = await browser.saved.read();
            const until = browser.now() + OWN_WRITE_MS;
            for (const key of message.changes.removed) {
              if (!isOf(saved.sites, key) || isMarker(saved, key)) continue;
              ownWrites.set(keyText(key), { value: undefined, until });
              await browser.cookies.remove(toChromeRemove(key));
            }
            for (const cookie of message.changes.set) {
              if (!isOf(saved.sites, cookie) || isMarker(saved, cookie)) continue;
              ownWrites.set(keyText(cookie), { value: cookie.value, until });
              // A cookie the browser refuses stays out: the app agrees with what it holds next.
              await browser.cookies.set(toChromeSet(cookie)).catch(() => undefined);
            }
            send({ _tag: "written", call: message.call });
          });
        case "unlink":
          unlinkAnswered?.();
          return forget();
        case "writeBookmarks":
        case "setSync":
          // Not in this turn: see `received`.
          return;
      }
    });

  /** The app's write of the bookmarks: in their own turn, so the cookies do not wait for it. */
  const writeBookmarksCall = (message: Extract<AppMessage, { readonly _tag: "writeBookmarks" }>) =>
    bookmarksTurn(() =>
      answerCall(message.call, async () => {
        const saved = await browser.saved.read();
        const before = linkedBookmarksOf(await browser.bookmarks.tree());
        if (saved.sync?.bookmarks === null || saved.sync === undefined || before === undefined)
          throw new Error("The bookmarks are not kept in step.");
        const made = await writeBookmarks(browser.bookmarks, before.roots, message.changes);
        const after = linkedBookmarksOf(await browser.bookmarks.tree());
        if (after === undefined) throw new Error("The bookmarks are past what the link keeps.");
        // Its own changes coming back are the same as told: they are not told again.
        toldBookmarks = JSON.stringify(after);
        send({ _tag: "bookmarksWritten", call: message.call, made, bookmarks: after });
      }),
    );

  const received = (message: AppMessage) => {
    if (message._tag === "writeBookmarks") return writeBookmarksCall(message);
    if (message._tag === "setSync") return setSync(message);
    return answer(message);
  };

  /** Whether the app hears what the link keeps in step now. */
  const canTell = () => port !== undefined && toldLinked;

  /** Tells the app the bookmarks, when they are kept in step and not the same as told. */
  const tellBookmarks = () =>
    bookmarksTurn(async () => {
      if (!canTell()) return;
      const saved = await browser.saved.read();
      if (saved.sync === undefined || saved.sync.bookmarks === null) return;
      const read = linkedBookmarksOf(await browser.bookmarks.tree());
      tooManyBookmarks = read === undefined;
      if (read === undefined) return;
      const text = JSON.stringify(read);
      if (text === toldBookmarks || !canTell()) return;
      toldBookmarks = text;
      send({ _tag: "bookmarks", bookmarks: read });
    });

  /** Tells the app what waits of the history. */
  const tellHistory = () =>
    historyTurn(async () => {
      if (!canTell()) return;
      const saved = await browser.saved.read();
      if (saved.sync?.history !== true) return;
      const queue = await browser.historyQueue.read();
      if (queue.whole) {
        const pages = await readHistory(browser.history, browser.now());
        if (!canTell()) return;
        send({ _tag: "history", pages, whole: true });
        return browser.historyQueue.write(queueTold(queue, queue));
      }
      const told: { urls: Array<string>; forgotten: ReadonlyArray<string> } = {
        urls: [],
        forgotten: queue.forgotten,
      };
      if (queue.urls.length > 0) {
        const pages = await readHistory(browser.history, browser.now(), queue.urls);
        if (!canTell()) return;
        if (pages.length > 0) send({ _tag: "history", pages, whole: false });
        told.urls = pages.map((page) => page.url);
      }
      if (queue.forgotten.length > 0) send({ _tag: "historyForgotten", urls: queue.forgotten });
      await browser.historyQueue.write(queueTold(queue, { whole: false, ...told }));
      if (told.urls.length < queue.urls.length) scheduleHistory();
    });

  const scheduleHistory = () => {
    historyGather ??= browser.later(HISTORY_GATHER_MS, () => {
      historyGather = undefined;
      void tellHistory();
    });
  };

  /** Changes what is kept in step, and tells the app. */
  const setSync = (wanted: {
    readonly bookmarks?: boolean | undefined;
    readonly history?: boolean | undefined;
  }) =>
    inTurn(async () => {
      const saved = await browser.saved.read();
      const was = saved.sync ?? NO_SYNC;
      const sync: LinkSync = {
        bookmarks:
          wanted.bookmarks === undefined
            ? was.bookmarks
            : wanted.bookmarks
              ? (was.bookmarks ?? browser.now())
              : null,
        history: wanted.history ?? was.history,
      };
      if (sync.bookmarks === was.bookmarks && sync.history === was.history) return;
      await browser.saved.write({ ...saved, sync });
      // Turned on, the history is read whole; turned off, nothing of it waits.
      if (sync.history !== was.history)
        await historyTurn(() =>
          browser.historyQueue.write(
            sync.history ? { ...NOTHING_QUEUED, whole: true } : NOTHING_QUEUED,
          ),
        );
      if (sync.bookmarks === null) {
        toldBookmarks = undefined;
        tooManyBookmarks = false;
      }
      send({ _tag: "syncChanged", sync });
    }).then(() => {
      void tellBookmarks();
      void tellHistory();
    });

  const connect = (saved: Saved, run: string) => {
    if (saved.link === undefined || saved.cookieStore === undefined) return;
    state = "connecting";
    toldLinked = false;
    toldBookmarks = undefined;
    const opened = browser.connect({
      received: (raw) => {
        const message = decodeAppMessage(raw);
        if (message._tag === "Some" && port === opened) void received(message.value);
      },
      ended: (why) => {
        if (port !== opened) return;
        port = undefined;
        if (why === "noHost") state = "noHost";
        else if (state === "connecting" || state === "linked" || state === "waiting")
          state = "appClosed";
        browser.retryLater();
      },
    });
    port = opened;
    send({
      _tag: "hello",
      protocol: LINK_PROTOCOL_VERSION,
      link: saved.link,
      browser: { kind: browser.kind, version: browser.version },
      extension: browser.extensionVersion,
      cookieStore: saved.cookieStore,
      browserRun: run,
      scope: saved.sites,
      sync: saved.sync ?? NO_SYNC,
      name: saved.name ?? "",
    });
  };

  /**
   * The browser's run, minted once a run. A new run reads the history whole
   * again: the browser tells an extension of a page removed from its history
   * only once no visit to it is left, so a visit removed alone is found so.
   */
  const runOf = async (saved: Saved) => {
    const known = await browser.run.read();
    if (known !== undefined) return known;
    const run = browser.mint();
    await browser.run.write(run);
    if (saved.sync?.history === true)
      await historyTurn(() => browser.historyQueue.write({ ...NOTHING_QUEUED, whole: true }));
    return run;
  };

  /**
   * Tells the app of an Unlink it did not hear, on a connection of its own,
   * until it answers; then starts again.
   */
  const tellUnheard = (unheard: Unheard) => {
    const opened = browser.connect({
      received: (raw) => {
        const message = decodeAppMessage(raw);
        if (message._tag === "Some" && message.value._tag === "unlink" && port === opened)
          void heard();
      },
      ended: () => {
        if (port !== opened) return;
        port = undefined;
        browser.retryLater();
      },
    });
    port = opened;
    send({
      _tag: "unheard",
      protocol: LINK_PROTOCOL_VERSION,
      link: unheard.link,
      scope: unheard.sites,
    });
  };

  /** The app heard the Unlink it missed. */
  const heard = () =>
    inTurn(async () => {
      const { unheard: _unheard, ...saved } = await browser.saved.read();
      await browser.saved.write(saved);
      port?.disconnect();
      port = undefined;
    }).then(() => start());

  const start = (): Promise<void> =>
    inTurn(async () => {
      if (port !== undefined) return;
      let saved = await browser.saved.read();
      if (saved.unheard !== undefined) {
        state = saved.stopped ?? "connecting";
        return tellUnheard(saved.unheard);
      }
      if (saved.stopped !== undefined) {
        state = saved.stopped;
        return;
      }
      saved = await withAccess(saved);
      const run = await runOf(saved);
      // A marker gone names a new store: the person cleared the browser's cookies.
      let cookieStore = saved.cookieStore;
      for (const site of saved.marked) {
        if (cookieStore === undefined) break;
        const held = await heldMarker(saved, site);
        if (held?.value !== cookieStore) cookieStore = undefined;
      }
      saved = {
        ...saved,
        link: saved.link ?? browser.mint(),
        marker: saved.marker ?? browser.mint(),
        cookieStore: cookieStore ?? browser.mint(),
        marked: saved.sites,
      };
      await browser.saved.write(saved);
      await mark(saved, saved.sites, saved.cookieStore ?? "");
      connect(saved, run);
    });

  /**
   * Takes the extension's state and access away: the markers, then the
   * sites' access. `unheard` is the Unlink the app has yet to hear, if any.
   */
  const forget = async (unheard?: Unheard) => {
    const saved = await browser.saved.read();
    gather?.cancel();
    gather = undefined;
    gathering.clear();
    bookmarksGather?.cancel();
    bookmarksGather = undefined;
    historyGather?.cancel();
    historyGather = undefined;
    await historyTurn(() => browser.historyQueue.write(NOTHING_QUEUED));
    for (const site of saved.sites) {
      const marker = markerOf(saved, site, saved.cookieStore ?? "");
      if (marker !== undefined) await browser.cookies.remove(toChromeRemove(marker));
    }
    await browser.permissions.remove(saved.sites.flatMap(originsOf));
    await browser.saved.write({
      ...NOTHING_SAVED,
      // The profile keeps its name for the next link.
      ...(saved.name === undefined ? {} : { name: saved.name }),
      stopped: "unlinked",
      ...(unheard === undefined ? {} : { unheard }),
    });
    port?.disconnect();
    port = undefined;
    state = "unlinked";
  };

  return {
    start,
    cookieChanged,
    accessRemoved: (origins) =>
      inTurn(async () => {
        const saved = await browser.saved.read();
        if (saved.sites.some((site) => originsOf(site).some((origin) => origins.includes(origin))))
          await withAccess(saved);
      }),
    view: async () => {
      if (port === undefined) await start();
      const saved = await browser.saved.read();
      const sync = saved.sync ?? NO_SYNC;
      return {
        state,
        sites: saved.sites,
        bookmarks: sync.bookmarks === null ? "off" : tooManyBookmarks ? "tooMany" : "on",
        history: sync.history,
        name: saved.name ?? "",
      };
    },
    share: (site) =>
      inTurn(async () => {
        const saved = await browser.saved.read();
        if (saved.sites.includes(site)) return;
        const next = {
          ...saved,
          sites: [...saved.sites, site].sort(),
          marked: [...saved.marked, site],
        };
        await browser.saved.write(next);
        if (next.cookieStore !== undefined) await mark(next, [site], next.cookieStore);
        send({ _tag: "scopeChanged", scope: next.sites });
      }),
    unshare: (site) =>
      inTurn(async () => {
        const saved = await browser.saved.read();
        if (!saved.sites.includes(site)) return;
        const marker = markerOf(saved, site, saved.cookieStore ?? "");
        if (marker !== undefined) await browser.cookies.remove(toChromeRemove(marker));
        const next = {
          ...saved,
          sites: saved.sites.filter((s) => s !== site),
          marked: saved.marked.filter((s) => s !== site),
        };
        await browser.saved.write(next);
        send({ _tag: "scopeChanged", scope: next.sites });
        await browser.permissions.remove(originsOf(site));
      }),
    unlink: async () => {
      const saved = await browser.saved.read();
      let answered = false;
      if (port !== undefined) {
        // The server forgets how the bookmarks paired before the link goes.
        if (saved.sync !== undefined && saved.sync.bookmarks !== null)
          send({ _tag: "syncChanged", sync: NO_SYNC });
        // The app hears which sites went, to ask the person about them, before the link closes.
        const answer = new Promise<boolean>((resolve) => {
          unlinkAnswered = () => resolve(true);
          browser.later(UNLINK_ANSWER_MS, () => resolve(false));
        });
        send({ _tag: "unlinked", scope: saved.sites });
        answered = await answer;
        unlinkAnswered = undefined;
      }
      // Unheard, the app is told as soon as it is reached again: now, if it is there.
      const unheard =
        answered || saved.link === undefined ? undefined : { link: saved.link, sites: saved.sites };
      await inTurn(() => forget(unheard));
      if (unheard !== undefined) await start();
    },
    relink: async () => {
      await inTurn(async () => {
        const { stopped: _stopped, ...saved } = await browser.saved.read();
        await browser.saved.write(saved);
      });
      await start();
    },
    bookmarksChanged: () => {
      bookmarksGather ??= browser.later(GATHER_MS, () => {
        bookmarksGather = undefined;
        void tellBookmarks();
      });
    },
    visited: (url) =>
      void historyTurn(async () => {
        if ((await browser.saved.read()).sync?.history !== true) return;
        await browser.historyQueue.write(queueVisited(await browser.historyQueue.read(), url));
      }).then(scheduleHistory),
    visitsRemoved: ({ allHistory, urls }) =>
      void historyTurn(async () => {
        if ((await browser.saved.read()).sync?.history !== true) return;
        const queue = await browser.historyQueue.read();
        await browser.historyQueue.write(queueForgotten(queue, urls, allHistory));
      }).then(scheduleHistory),
    setSync,
    rename: (name) =>
      inTurn(async () => {
        const saved = await browser.saved.read();
        const trimmed = name.trim().slice(0, MAX_PROFILE_NAME).trim();
        if ((saved.name ?? "") === trimmed) return;
        await browser.saved.write({ ...saved, name: trimmed });
        send({ _tag: "named", name: trimmed });
      }),
  };
};
