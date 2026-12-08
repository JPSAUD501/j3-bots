// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics globalTimers:off -- the link runs on promises, which the test lets settle on the platform's timers.
import { BookmarkId, type BrowserCookie } from "@j3-bots/contracts";
import { describe, expect, it } from "vite-plus/test";
import type { ChromeBookmark } from "./bookmarks.ts";
import type { ChromeCookie } from "./cookies.ts";
import { type HistoryQueue, NOTHING_QUEUED } from "./history.ts";
import { GATHER_MS, type Link, makeLink, MARKER_NAME, NOTHING_SAVED, type Saved } from "./link.ts";
import {
  type AppMessage,
  type ExtensionMessage,
  LINK_PROTOCOL_VERSION,
  MAX_MESSAGE_TO_EXTENSION,
} from "./protocol.ts";
import { originsOf, siteOfHost } from "./sites.ts";

// The extension's side of the link against a fake browser: cookies,
// bookmarks and history kept in memory, which report their changes as
// Chrome's events do, and the app played by the test over a fake native
// connection.

const LASTS = 4_000_000_000;

const cookie = (name: string, value: string, domain: string): BrowserCookie => ({
  name,
  value,
  domain,
  hostOnly: false,
  path: "/",
  secure: true,
  httpOnly: true,
  sameSite: "lax",
  expires: LASTS,
});

const keyOf = (c: { domain: string; name: string; path: string }) =>
  `${c.domain.replace(/^\./, "")} ${c.path} ${c.name}`;

/** A browser in memory, and the app at the other end of its native connection. */
const fakeBrowser = (saved: Saved = NOTHING_SAVED) => {
  const jar = new Map<string, ChromeCookie>();
  const granted = new Set<string>();
  let kept = saved;
  let run: string | undefined;
  let minted = 0;
  let clock = 1_000_000;
  const timers: Array<{ at: number; run: () => void; cancelled: boolean }> = [];
  const posted: Array<ExtensionMessage> = [];
  let toLink: ((message: unknown) => void) | undefined;
  let ended: ((why: "noHost" | "ended") => void) | undefined;
  let link: Link | undefined;
  let retries = 0;

  const report = (changed: ChromeCookie, removed: boolean, cause: string) =>
    link?.cookieChanged({ cookie: changed, removed, cause });

  const store = (next: ChromeCookie, cause: string) => {
    const known = jar.get(keyOf(next));
    if (known !== undefined) report(known, true, "overwrite");
    jar.set(keyOf(next), next);
    report(next, false, cause);
  };

  let failsRemovals = false;

  // The bookmarks, as Chrome keeps them: its bar `1`, other bookmarks `2` and mobile ones `3`.
  interface Node {
    readonly id: string;
    parent: string;
    title: string;
    url?: string;
  }
  const nodes = new Map<string, Node>();
  const children = new Map<string, Array<string>>([
    ["0", ["1", "2", "3"]],
    ["1", []],
    ["2", []],
    ["3", []],
  ]);
  let bookmarkIds = 10;
  const ROOT_TYPES: Record<string, string> = { "1": "bookmarks-bar", "2": "other", "3": "mobile" };
  const treeOf = (id: string, index: number): ChromeBookmark => {
    const node = nodes.get(id);
    const kids = children.get(id);
    return {
      id,
      index,
      title: node?.title ?? "",
      ...(node?.url === undefined ? {} : { url: node.url }),
      ...(ROOT_TYPES[id] === undefined ? {} : { folderType: ROOT_TYPES[id] }),
      ...(kids === undefined ? {} : { children: kids.map(treeOf) }),
    };
  };
  const placeOf = (id: string) => {
    const parent = nodes.get(id)?.parent;
    const index = parent === undefined ? -1 : (children.get(parent)?.indexOf(id) ?? -1);
    return parent === undefined || index === -1 ? undefined : { parentId: parent, index };
  };
  const bookmarksChanged = () => link?.bookmarksChanged();
  const putBookmark = (details: {
    parentId: string;
    index: number;
    title: string;
    url?: string;
  }) => {
    const id = String(++bookmarkIds);
    const kids = children.get(details.parentId);
    if (kids === undefined) throw new Error("No such folder.");
    nodes.set(id, {
      id,
      parent: details.parentId,
      title: details.title,
      ...(details.url === undefined ? {} : { url: details.url }),
    });
    if (details.url === undefined) children.set(id, []);
    kids.splice(details.index, 0, id);
    bookmarksChanged();
    return id;
  };

  // The history: each page with its visits.
  const pages = new Map<string, { title: string; visits: Array<number> }>();
  let historyQueue: HistoryQueue = NOTHING_QUEUED;

  const hasAccess = (domain: string) => {
    const site = siteOfHost(domain);
    return site !== undefined && originsOf(site).every((origin) => granted.has(origin));
  };

  const browser = {
    kind: "chrome" as const,
    version: "142",
    extensionVersion: "1.0.0",
    cookies: {
      getAll: async (domain: string) =>
        [...jar.values()].filter(
          (each) =>
            hasAccess(each.domain) &&
            (each.domain.replace(/^\./, "") === domain || each.domain.endsWith(`.${domain}`)),
        ),
      set: async (details: {
        name: string;
        value: string;
        domain?: string;
        url: string;
        path: string;
        secure: boolean;
        httpOnly: boolean;
        sameSite: ChromeCookie["sameSite"];
        expirationDate?: number;
      }) => {
        const host = new URL(details.url).hostname;
        if (!hasAccess(host)) throw new Error("No access to the site.");
        store(
          {
            name: details.name,
            value: details.value,
            domain: details.domain === undefined ? host : `.${details.domain}`,
            hostOnly: details.domain === undefined,
            path: details.path,
            secure: details.secure,
            httpOnly: details.httpOnly,
            sameSite: details.sameSite,
            session: details.expirationDate === undefined,
            expirationDate: details.expirationDate,
          },
          "explicit",
        );
      },
      remove: async (details: { url: string; name: string }) => {
        if (failsRemovals) throw new Error("The browser failed the removal.");
        const url = new URL(details.url);
        for (const [key, each] of jar)
          if (
            each.name === details.name &&
            each.domain.replace(/^\./, "") === url.hostname &&
            each.path === url.pathname
          ) {
            jar.delete(key);
            report(each, true, "explicit");
          }
      },
    },
    permissions: {
      contains: async (origins: ReadonlyArray<string>) =>
        origins.every((origin) => granted.has(origin)),
      remove: async (origins: ReadonlyArray<string>) => {
        for (const origin of origins) granted.delete(origin);
      },
    },
    saved: {
      read: async () => kept,
      write: async (next: Saved) => {
        kept = next;
      },
    },
    bookmarks: {
      tree: async () => [treeOf("0", 0)],
      place: async (id: string) => placeOf(id),
      create: async (details: { parentId: string; index: number; title: string; url?: string }) =>
        putBookmark(details),
      update: async (id: string, changes: { title: string; url?: string }) => {
        const node = nodes.get(id);
        if (node === undefined) throw new Error("No such bookmark.");
        node.title = changes.title;
        if (changes.url !== undefined) node.url = changes.url;
        bookmarksChanged();
      },
      move: async (id: string, to: { parentId: string; index: number }) => {
        const node = nodes.get(id);
        const from = placeOf(id);
        const into = children.get(to.parentId);
        if (node === undefined || from === undefined || into === undefined)
          throw new Error("No such bookmark.");
        children.get(from.parentId)?.splice(from.index, 1);
        // As Chrome, an index past the node's own in its folder counts the node.
        into.splice(
          from.parentId === to.parentId && to.index > from.index ? to.index - 1 : to.index,
          0,
          id,
        );
        node.parent = to.parentId;
        bookmarksChanged();
      },
      removeTree: async (id: string) => {
        const from = placeOf(id);
        if (from === undefined) throw new Error("No such bookmark.");
        children.get(from.parentId)?.splice(from.index, 1);
        nodes.delete(id);
        bookmarksChanged();
      },
    },
    history: {
      search: async (query: { startTime: number; maxResults: number }) =>
        [...pages]
          .filter(([, page]) => page.visits.some((at) => at >= query.startTime))
          .toSorted(([, a], [, b]) => Math.max(...b.visits) - Math.max(...a.visits))
          .slice(0, query.maxResults)
          .map(([url, page]) => ({ url, title: page.title })),
      visits: async (url: string) =>
        (pages.get(url)?.visits ?? []).map((at) => ({ visitTime: at, transition: "link" })),
    },
    historyQueue: {
      read: async () => historyQueue,
      write: async (next: HistoryQueue) => {
        historyQueue = next;
      },
    },
    run: {
      read: async () => run,
      write: async (next: string) => {
        run = next;
      },
    },
    connect: (handlers: {
      received: (message: unknown) => void;
      ended: (why: "noHost" | "ended") => void;
    }) => {
      toLink = handlers.received;
      ended = handlers.ended;
      return {
        post: (message: ExtensionMessage) => void posted.push(message),
        disconnect: () => {
          toLink = undefined;
        },
      };
    },
    mint: () => `minted-id-${String(++minted).padStart(8, "0")}`,
    now: () => clock,
    later: (ms: number, run: () => void) => {
      const timer = { at: clock + ms, run, cancelled: false };
      timers.push(timer);
      return {
        cancel: () => {
          timer.cancelled = true;
        },
      };
    },
    retryLater: () => {
      retries += 1;
    },
  };

  /** Lets the link's promises run. */
  const settle = async () => {
    for (let i = 0; i < 50; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  };

  return {
    browser,
    attach: (made: Link) => {
      link = made;
    },
    settle,
    /** Time passes, after what is pending ran: timers due run. */
    pass: async (ms: number) => {
      await settle();
      clock += ms;
      for (const timer of timers.splice(0))
        if (timer.at <= clock) {
          if (!timer.cancelled) timer.run();
        } else timers.push(timer);
      await settle();
    },
    /** The person gives the extension access to `site`. */
    grant: (site: string) => {
      for (const origin of originsOf(site)) granted.add(origin);
    },
    /** The browser fails each removal from now on. */
    failRemovals: () => {
      failsRemovals = true;
    },
    /** The app closes: the connection ends. */
    appCloses: () => {
      ended?.("ended");
      toLink = undefined;
    },
    /** The site's own pages set a cookie. */
    siteSets: (set: BrowserCookie) =>
      store(
        {
          name: set.name,
          value: set.value,
          domain: set.hostOnly ? set.domain : `.${set.domain}`,
          hostOnly: set.hostOnly,
          path: set.path,
          secure: set.secure,
          httpOnly: set.httpOnly,
          sameSite: set.sameSite,
          session: set.expires === undefined,
          expirationDate: set.expires,
          partitionKey: set.partition,
        },
        "explicit",
      ),
    /** The person clears the browser's cookies, which Chrome reports as removals one by one. */
    clearAll: () => {
      for (const [key, each] of jar) {
        jar.delete(key);
        report(each, true, "explicit");
      }
    },
    /** The browser closes and starts again. */
    restart: () => {
      run = undefined;
      for (const [key, each] of jar) if (each.session) jar.delete(key);
      ended?.("ended");
      toLink = undefined;
    },
    /** The person bookmarks `url` in the bar's end, or makes a folder there. */
    bookmark: (title: string, url?: string) =>
      putBookmark({
        parentId: "1",
        index: children.get("1")?.length ?? 0,
        title,
        ...(url === undefined ? {} : { url }),
      }),
    /** The person renames a bookmark. */
    rename: (id: string, title: string) => {
      const node = nodes.get(id);
      if (node !== undefined) node.title = title;
      bookmarksChanged();
    },
    /** The bookmarks bar's titles, in order. */
    bar: () => (children.get("1") ?? []).map((id) => nodes.get(id)?.title),
    /** The person visits `url` now. */
    visit: (url: string, title: string) => {
      const page = pages.get(url) ?? { title, visits: [] };
      page.title = title;
      page.visits.push(clock);
      pages.set(url, page);
      link?.visited(url);
    },
    /** The person removes `url` from the history. */
    forgetPage: (url: string) => {
      pages.delete(url);
      link?.visitsRemoved({ allHistory: false, urls: [url] });
    },
    app: (message: AppMessage) => toLink?.(message),
    posted,
    held: () =>
      [...jar.values()]
        .map((each) => `${each.domain.replace(/^\./, "")} ${each.name}=${each.value}`)
        .sort(),
    saved: () => kept,
    granted: () => [...granted],
    retries: () => retries,
  };
};

/** A browser whose link is started, linked by the app, and shares `sites`. */
const linked = async (sites: ReadonlyArray<string>, saved?: Saved) => {
  const fake = fakeBrowser(saved);
  const link = makeLink(fake.browser);
  fake.attach(link);
  await link.start();
  fake.app({ _tag: "status", status: "linked" });
  for (const site of sites) {
    fake.grant(site);
    await link.share(site);
  }
  await fake.settle();
  return { fake, link };
};

const hellos = (posted: ReadonlyArray<ExtensionMessage>) =>
  posted.flatMap((message) => (message._tag === "hello" ? [message] : []));

const changes = (posted: ReadonlyArray<ExtensionMessage>) =>
  posted.flatMap((message) => (message._tag === "cookiesChanged" ? [message.changes] : []));

describe("J3 Link's side of the link", () => {
  it("gives the app the cookies of the sites shared, and no other, nor its markers", async () => {
    const { fake } = await linked(["x.test"]);
    fake.grant("y.test");
    fake.siteSets(cookie("sid", "a", "mail.x.test"));
    fake.siteSets(cookie("sid", "b", "y.test"));
    await fake.settle();

    fake.app({ _tag: "readCookies", call: 1 });
    await fake.settle();
    const answer = fake.posted.find((message) => message._tag === "cookies");
    expect(answer?._tag === "cookies" ? answer.cookies.map((c) => c.domain) : []).toEqual([
      "mail.x.test",
    ]);
    expect(fake.held()).toContain(`x.test ${MARKER_NAME}=${fake.saved().cookieStore}`);
    const [hello] = hellos(fake.posted);
    expect(hello?.scope).toEqual([]);
    expect(fake.posted).toContainEqual({ _tag: "scopeChanged", scope: ["x.test"] });
  });

  it("tells the app what its sites change, but not the app's own writes coming back", async () => {
    const { fake } = await linked(["x.test"]);
    fake.app({
      _tag: "writeCookies",
      call: 2,
      changes: {
        set: [cookie("sid", "from-j3", "x.test"), cookie("sid", "no", "z.test")],
        removed: [],
      },
    });
    await fake.settle();
    expect(fake.posted).toContainEqual({ _tag: "written", call: 2 });
    expect(fake.held()).toContain("x.test sid=from-j3");
    expect(fake.held().some((held) => held.startsWith("z.test"))).toBe(false);

    fake.siteSets(cookie("pref", "dark", "x.test"));
    await fake.pass(GATHER_MS);
    expect(changes(fake.posted)).toEqual([
      { set: [cookie("pref", "dark", "x.test")], removed: [] },
    ]);
  });

  it("clearing the browser's cookies names a new store, and the removals do not go", async () => {
    const { fake } = await linked(["x.test"]);
    fake.siteSets(cookie("sid", "a", "x.test"));
    await fake.pass(GATHER_MS);
    const before = fake.saved().cookieStore;
    fake.posted.length = 0;

    fake.clearAll();
    await fake.pass(GATHER_MS);
    expect(changes(fake.posted)).toEqual([]);
    const [hello] = hellos(fake.posted);
    expect(hello?.cookieStore).toBeDefined();
    expect(hello?.cookieStore).not.toBe(before);
    expect(hello?.scope).toEqual(["x.test"]);
    // The new store's marker is set again.
    expect(fake.held()).toEqual([`x.test ${MARKER_NAME}=${hello?.cookieStore}`]);
  });

  it("a new run of the browser keeps its store while the markers stay, and names a new one when they went", async () => {
    const { fake, link } = await linked(["x.test"]);
    const [first] = hellos(fake.posted);
    const store = fake.saved().cookieStore;
    fake.posted.length = 0;

    fake.restart();
    await link.start();
    const [again] = hellos(fake.posted);
    expect(again?.cookieStore).toBe(store);
    expect(again?.browserRun).not.toBe(first?.browserRun);

    // Cleared while it was closed: the marker is gone at the next start.
    fake.restart();
    fake.clearAll();
    fake.posted.length = 0;
    await link.start();
    const [cleared] = hellos(fake.posted);
    expect(cleared?.cookieStore).not.toBe(store);
  });

  it("Unlink tells the app the sites, then takes the access and the markers away", async () => {
    const { fake, link } = await linked(["x.test", "y.test"]);
    const unlinking = link.unlink();
    await fake.settle();
    expect(fake.posted).toContainEqual({ _tag: "unlinked", scope: ["x.test", "y.test"] });
    fake.app({ _tag: "unlink" });
    await unlinking;
    await fake.settle();
    expect(fake.granted()).toEqual([]);
    expect(fake.held()).toEqual([]);
    expect(fake.saved()).toEqual({ ...NOTHING_SAVED, stopped: "unlinked" });
    expect((await link.view()).state).toBe("unlinked");
  });

  it("stops sharing a site whose access the browser's settings took away", async () => {
    const { fake, link } = await linked(["x.test", "y.test"]);
    await fake.browser.permissions.remove(originsOf("y.test"));
    await link.accessRemoved(originsOf("y.test"));
    expect(fake.posted.at(-1)).toEqual({ _tag: "scopeChanged", scope: ["x.test"] });
    expect(fake.saved().sites).toEqual(["x.test"]);
  });

  it("waits for the person after a no from the app, until they ask to link again", async () => {
    const fake = fakeBrowser();
    const link = makeLink(fake.browser);
    fake.attach(link);
    await link.start();
    fake.app({ _tag: "status", status: "declined" });
    await fake.settle();
    expect((await link.view()).state).toBe("declined");
    fake.posted.length = 0;
    await link.relink();
    expect(hellos(fake.posted)).toHaveLength(1);
  });

  it("gives a partitioned cookie only when the site it is under is shared too", async () => {
    const { fake } = await linked(["widget.test", "x.test"]);
    fake.grant("y.test");
    const under = (name: string, top: string): BrowserCookie => ({
      ...cookie(name, "1", "widget.test"),
      partition: { topLevelSite: `https://${top}`, hasCrossSiteAncestor: false },
    });
    fake.siteSets(under("on-x", "x.test"));
    fake.siteSets(under("on-y", "y.test"));
    await fake.pass(GATHER_MS);
    expect(changes(fake.posted).flatMap(({ set }) => set.map((c) => c.name))).toEqual(["on-x"]);

    fake.app({ _tag: "readCookies", call: 1 });
    await fake.settle();
    const answer = fake.posted.find((message) => message._tag === "cookies");
    expect(answer?._tag === "cookies" ? answer.cookies.map((c) => c.name) : []).toEqual(["on-x"]);
  });

  it("gives a big jar in parts the browser takes, each with the sites it was read under", async () => {
    const { fake } = await linked(["x.test"]);
    for (let i = 0; i < 400; i++) fake.siteSets(cookie(`c${i}`, "v".repeat(4000), "x.test"));
    await fake.pass(GATHER_MS);
    fake.posted.length = 0;

    fake.app({ _tag: "readCookies", call: 7 });
    await fake.settle();
    const parts = fake.posted.flatMap((message) => (message._tag === "cookies" ? [message] : []));
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.map((part) => part.last)).toEqual(parts.map((_, at) => at === parts.length - 1));
    expect(parts.every((part) => part.call === 7 && part.scope.join() === "x.test")).toBe(true);
    const largest = Math.max(...parts.map((part) => JSON.stringify(part).length));
    expect(largest).toBeLessThan(MAX_MESSAGE_TO_EXTENSION);
    expect(parts.flatMap((part) => part.cookies)).toHaveLength(400);
  });

  it("tells the app at once when the browser fails a call", async () => {
    const { fake } = await linked(["x.test"]);
    fake.siteSets(cookie("sid", "a", "x.test"));
    await fake.pass(GATHER_MS);
    fake.failRemovals();
    fake.app({
      _tag: "writeCookies",
      call: 3,
      changes: { set: [], removed: [cookie("sid", "a", "x.test")] },
    });
    await fake.settle();
    expect(fake.posted).toContainEqual({ _tag: "failed", call: 3 });
    expect(fake.posted).not.toContainEqual({ _tag: "written", call: 3 });
  });

  it("tells the app of an Unlink it did not hear as soon as it is reached again", async () => {
    const { fake, link } = await linked(["x.test"]);
    const [hello] = hellos(fake.posted);
    fake.appCloses();
    await fake.settle();
    fake.posted.length = 0;

    await link.unlink();
    await fake.settle();
    expect(fake.granted()).toEqual([]);
    expect(fake.posted).toEqual([
      { _tag: "unheard", protocol: LINK_PROTOCOL_VERSION, link: hello?.link, scope: ["x.test"] },
    ]);
    expect((await link.view()).state).toBe("unlinked");

    fake.app({ _tag: "unlink" });
    await fake.settle();
    expect(fake.saved()).toEqual({ ...NOTHING_SAVED, stopped: "unlinked" });
    fake.posted.length = 0;
    await link.start();
    expect(fake.posted).toEqual([]);
  });
});

/** The messages of `tag` the extension posted. */
const told = <T extends ExtensionMessage["_tag"]>(
  posted: ReadonlyArray<ExtensionMessage>,
  tag: T,
): ReadonlyArray<Extract<ExtensionMessage, { readonly _tag: T }>> =>
  posted.filter(
    (message): message is Extract<ExtensionMessage, { readonly _tag: T }> => message._tag === tag,
  );

describe("J3 Link's bookmarks and history", () => {
  it("tells the bookmarks once they are on, makes the server's changes, and does not tell them back", async () => {
    const { fake, link } = await linked([]);
    fake.bookmark("Docs", "https://docs.example/");
    await link.setSync({ bookmarks: true });
    await fake.pass(GATHER_MS);
    expect(told(fake.posted, "syncChanged").at(-1)?.sync.bookmarks).not.toBeNull();
    const first = told(fake.posted, "bookmarks");
    expect(first.map(({ bookmarks }) => bookmarks.nodes.map((node) => node.title))).toEqual([
      ["Docs"],
    ]);

    fake.posted.length = 0;
    const ref = BookmarkId.make("bookmark-made-in-j3");
    fake.app({
      _tag: "writeBookmarks",
      call: 7,
      changes: [
        {
          _tag: "create",
          ref,
          parent: { _tag: "root", root: "bar" },
          after: null,
          title: "From J3",
          url: "https://j3.example/",
        },
      ],
    });
    await fake.pass(GATHER_MS);
    expect(fake.bar()).toEqual(["From J3", "Docs"]);
    const [written] = told(fake.posted, "bookmarksWritten");
    expect(written?.call).toBe(7);
    expect(written?.made.map((made) => made.ref)).toEqual([ref]);
    // The browser's events for the write's own change are not told again.
    expect(told(fake.posted, "bookmarks")).toEqual([]);

    const madeId = written?.made[0]?.id ?? "";
    fake.rename(madeId, "Renamed in Chrome");
    await fake.pass(GATHER_MS);
    expect(
      told(fake.posted, "bookmarks").map(({ bookmarks }) =>
        bookmarks.nodes.map((node) => node.title),
      ),
    ).toEqual([["Renamed in Chrome", "Docs"]]);
  });

  it("turns its bookmarks off when the app says so", async () => {
    const { fake, link } = await linked([]);
    await link.setSync({ bookmarks: true });
    fake.app({ _tag: "setSync", bookmarks: false });
    await fake.settle();
    expect(told(fake.posted, "syncChanged").at(-1)?.sync.bookmarks).toBeNull();
    expect((await link.view()).bookmarks).toBe("off");
  });

  it("keeps the history's changes while the app is closed, and tells them once it is reached", async () => {
    const { fake, link } = await linked([]);
    fake.visit("https://a.example/", "A");
    await link.setSync({ history: true });
    await fake.settle();
    expect(told(fake.posted, "history").map(({ pages, whole }) => [pages.length, whole])).toEqual([
      [1, true],
    ]);

    fake.appCloses();
    await fake.settle();
    fake.posted.length = 0;
    await fake.pass(1_000);
    fake.visit("https://b.example/", "B");
    fake.forgetPage("https://a.example/");
    await fake.pass(60_000);
    expect(told(fake.posted, "history")).toEqual([]);

    await link.start();
    fake.app({ _tag: "status", status: "linked" });
    await fake.settle();
    expect(
      told(fake.posted, "history").map(({ pages, whole }) => [pages.map((p) => p.url), whole]),
    ).toEqual([[["https://b.example/"], false]]);
    expect(told(fake.posted, "historyForgotten")).toEqual([
      { _tag: "historyForgotten", urls: ["https://a.example/"] },
    ]);
  });
});
