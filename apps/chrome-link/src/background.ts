// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics globalTimers:off -- the extension's service worker hands the link the browser's own timers; no Effect program runs here.
// @effect-diagnostics globalDate:off -- and the browser's wall clock, which cookie expiry dates are in.
import * as Schema from "effect/Schema";
import type { ChromeBookmark } from "./bookmarks.ts";
import { type HistoryQueue, NOTHING_QUEUED } from "./history.ts";
import { makeLink, NOTHING_SAVED, type Saved } from "./link.ts";
import { decodePopupRequest } from "./popupRequest.ts";
import { type LinkedBrowser, LinkSync, NATIVE_HOST_NAME } from "./protocol.ts";
import { siteOfAccess } from "./sites.ts";

// J3 Link's service worker: the link over the browser's own APIs. An open
// connection to the app's native host keeps it running (Chrome 105 and
// later); without one, an alarm wakes it to reach the app again.

const SAVED_KEY = "link";
const HISTORY_KEY = "history";
const RUN_KEY = "run";
const RETRY_ALARM = "reach-the-app";

const SavedSchema = Schema.Struct({
  link: Schema.optional(Schema.String),
  cookieStore: Schema.optional(Schema.String),
  sites: Schema.Array(Schema.String),
  marker: Schema.optional(Schema.String),
  marked: Schema.Array(Schema.String),
  stopped: Schema.optional(Schema.Literals(["unlinked", "declined", "otherProtocol"])),
  unheard: Schema.optional(
    Schema.Struct({ link: Schema.String, sites: Schema.Array(Schema.String) }),
  ),
  sync: Schema.optional(LinkSync),
  name: Schema.optional(Schema.String),
});
const decodeSaved = Schema.decodeUnknownOption(SavedSchema);

const HistoryQueueSchema = Schema.Struct({
  whole: Schema.Boolean,
  urls: Schema.Array(Schema.String),
  forgotten: Schema.Array(Schema.String),
});
const decodeHistoryQueue = Schema.decodeUnknownOption(HistoryQueueSchema);

/** A node of the browser's bookmarks, with `folderType`, which Chrome 134 added. */
const bookmarkOf = (node: chrome.bookmarks.BookmarkTreeNode): ChromeBookmark => {
  const folderType: unknown = Reflect.get(node, "folderType");
  return {
    id: node.id,
    index: node.index,
    title: node.title,
    url: node.url,
    folderType: typeof folderType === "string" ? folderType : undefined,
    children: node.children?.map(bookmarkOf),
  };
};

const Brands = Schema.Struct({
  brands: Schema.Array(Schema.Struct({ brand: Schema.String, version: Schema.String })),
});
const decodeBrands = Schema.decodeUnknownOption(Brands);

/** The browser this is, by the brands it names itself with, and its major version. */
const whichBrowser = (): { readonly kind: LinkedBrowser; readonly version: string } => {
  const found = decodeBrands(Reflect.get(navigator, "userAgentData"));
  const brands = found._tag === "Some" ? found.value.brands : [];
  const named = (brand: string) => brands.find((each) => each.brand === brand);
  const edge = named("Microsoft Edge");
  if (edge !== undefined) return { kind: "edge", version: edge.version };
  const brave = named("Brave");
  if (brave !== undefined) return { kind: "brave", version: brave.version };
  const chrome = named("Google Chrome");
  if (chrome !== undefined) return { kind: "chrome", version: chrome.version };
  return { kind: "chromium", version: named("Chromium")?.version ?? "" };
};

/** 128 random bits, in hex. */
const mint = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");

const link = makeLink({
  ...whichBrowser(),
  extensionVersion: chrome.runtime.getManifest().version,
  cookies: {
    getAll: (domain) => chrome.cookies.getAll({ domain, partitionKey: {} }),
    set: async (details) => {
      await chrome.cookies.set(details);
    },
    remove: async (details) => {
      await chrome.cookies.remove(details);
    },
  },
  permissions: {
    contains: (origins) => chrome.permissions.contains({ origins: [...origins] }),
    remove: async (origins) => {
      if (origins.length > 0) await chrome.permissions.remove({ origins: [...origins] });
    },
  },
  saved: {
    read: async (): Promise<Saved> => {
      const found = decodeSaved((await chrome.storage.local.get(SAVED_KEY))[SAVED_KEY]);
      return found._tag === "Some" ? found.value : NOTHING_SAVED;
    },
    write: (saved) => chrome.storage.local.set({ [SAVED_KEY]: saved }),
  },
  bookmarks: {
    tree: async () => (await chrome.bookmarks.getTree()).map(bookmarkOf),
    place: async (id) => {
      try {
        const [node] = await chrome.bookmarks.get(id);
        return node?.parentId === undefined || node.index === undefined
          ? undefined
          : { parentId: node.parentId, index: node.index };
      } catch {
        return undefined;
      }
    },
    create: async (details) => (await chrome.bookmarks.create(details)).id,
    update: async (id, changes) => {
      await chrome.bookmarks.update(id, changes);
    },
    move: async (id, to) => {
      await chrome.bookmarks.move(id, to);
    },
    removeTree: (id) => chrome.bookmarks.removeTree(id),
  },
  history: {
    search: (query) => chrome.history.search(query),
    visits: (url) => chrome.history.getVisits({ url }),
  },
  historyQueue: {
    read: async (): Promise<HistoryQueue> => {
      const found = decodeHistoryQueue((await chrome.storage.local.get(HISTORY_KEY))[HISTORY_KEY]);
      return found._tag === "Some" ? found.value : NOTHING_QUEUED;
    },
    write: (queue) => chrome.storage.local.set({ [HISTORY_KEY]: queue }),
  },
  run: {
    read: async () => {
      const run: unknown = (await chrome.storage.session.get(RUN_KEY))[RUN_KEY];
      return typeof run === "string" ? run : undefined;
    },
    write: (run) => chrome.storage.session.set({ [RUN_KEY]: run }),
  },
  connect: ({ received, ended }) => {
    const port = chrome.runtime.connectNative(NATIVE_HOST_NAME);
    port.onMessage.addListener((message: unknown) => received(message));
    port.onDisconnect.addListener(() => {
      const reason = chrome.runtime.lastError?.message ?? "";
      ended(/not found|forbidden/i.test(reason) ? "noHost" : "ended");
    });
    return { post: (message) => port.postMessage(message), disconnect: () => port.disconnect() };
  },
  mint,
  now: () => Date.now(),
  later: (ms, run) => {
    const timer = setTimeout(run, ms);
    return { cancel: () => clearTimeout(timer) };
  },
  retryLater: () => void chrome.alarms.create(RETRY_ALARM, { delayInMinutes: 1 }),
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === RETRY_ALARM) void link.start();
});
chrome.cookies.onChanged.addListener((change) => link.cookieChanged(change));

// The bookmarks' changes, but those an import makes one by one: it is told once done.
let importing = false;
const bookmarksChanged = () => {
  if (!importing) link.bookmarksChanged();
};
chrome.bookmarks.onCreated.addListener(bookmarksChanged);
chrome.bookmarks.onRemoved.addListener(bookmarksChanged);
chrome.bookmarks.onChanged.addListener(bookmarksChanged);
chrome.bookmarks.onMoved.addListener(bookmarksChanged);
chrome.bookmarks.onChildrenReordered.addListener(bookmarksChanged);
chrome.bookmarks.onImportBegan.addListener(() => {
  importing = true;
});
chrome.bookmarks.onImportEnded.addListener(() => {
  importing = false;
  link.bookmarksChanged();
});
chrome.history.onVisited.addListener((item) => {
  if (item.url !== undefined) link.visited(item.url);
});
chrome.history.onVisitRemoved.addListener((removed) =>
  link.visitsRemoved({ allHistory: removed.allHistory, urls: removed.urls ?? [] }),
);

/**
 * Access the person gives a site, from the popup's Share or the browser's
 * own settings, shares it (`siteOfAccess`: never an address or
 * `localhost`); access taken away stops sharing it.
 */
chrome.permissions.onAdded.addListener((granted) => {
  for (const origin of granted.origins ?? []) {
    const site = siteOfAccess(origin);
    if (site !== undefined) void link.share(site);
  }
});
chrome.permissions.onRemoved.addListener((taken) => void link.accessRemoved(taken.origins ?? []));

chrome.runtime.onMessage.addListener((raw: unknown, sender, respond) => {
  // Only the extension's own pages: its popup.
  if (sender.id !== chrome.runtime.id || sender.tab !== undefined) return false;
  const request = decodePopupRequest(raw);
  if (request._tag === "None") return false;
  const asked = request.value;
  const done =
    asked._tag === "unshare"
      ? link.unshare(asked.site)
      : asked._tag === "unlink"
        ? link.unlink()
        : asked._tag === "relink"
          ? link.relink()
          : asked._tag === "setSync"
            ? link.setSync(asked)
            : asked._tag === "rename"
              ? link.rename(asked.name)
              : Promise.resolve();
  void done.then(link.view).then(respond);
  return true;
});

void link.start();
