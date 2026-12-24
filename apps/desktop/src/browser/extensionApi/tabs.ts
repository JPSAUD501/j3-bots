// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserTabRef } from "@j3-bots/contracts";
import type { BrowserWindowId, TabGroupId } from "@j3-bots/desktop-bridge";
import * as Schema from "effect/Schema";
import { app, type BrowserWindow, type WebContents } from "electron";
import { type ExtensionHost, type HostTab, type Loaded, urlOf } from "./loaded.ts";
import { anyMatches, globMatches as titleMatches } from "@j3-bots/browser/extensions";
import { type Caller, refuse, type Router } from "./router.ts";

// `chrome.tabs` and `chrome.windows` over the browser's own tabs and windows
// (decision 0178): a tab's id is its page's `WebContents` id, which
// Electron's own APIs (`tabs.sendMessage`, `scripting`) name it by too. A tab
// that sleeps is a discarded one, and keeps the id of the page it had until it
// wakes in a page of another, which is told as Chrome tells a page replaced
// (`tabs.onReplaced`). A window's id is the app's own for it. A private tab is none of theirs.
// What the extensions hear of the strip (created, moved, attached, active,
// removed) is read from it after each change, against what it held before;
// what a tab's page does (its address, title, loading, sound) from the page.
// Behaviour follows Chrome's documentation
// (https://developer.chrome.com/docs/extensions/reference/api/tabs,
// .../windows).

const WINDOW_ID_NONE = -1;
const WINDOW_ID_CURRENT = -2;
const GROUP_ID_NONE = -1;

const opt = Schema.optional;
const TabIds = Schema.Union([Schema.Int, Schema.Array(Schema.Int)]);

const QueryInfo = Schema.Struct({
  active: opt(Schema.Boolean),
  pinned: opt(Schema.Boolean),
  audible: opt(Schema.Boolean),
  muted: opt(Schema.Boolean),
  highlighted: opt(Schema.Boolean),
  discarded: opt(Schema.Boolean),
  frozen: opt(Schema.Boolean),
  autoDiscardable: opt(Schema.Boolean),
  currentWindow: opt(Schema.Boolean),
  lastFocusedWindow: opt(Schema.Boolean),
  status: opt(Schema.String),
  title: opt(Schema.String),
  url: opt(Schema.Union([Schema.String, Schema.Array(Schema.String)])),
  groupId: opt(Schema.Int),
  windowId: opt(Schema.Int),
  windowType: opt(Schema.String),
  index: opt(Schema.Int),
});

const CreateProperties = Schema.Struct({
  windowId: opt(Schema.Int),
  index: opt(Schema.Int),
  url: opt(Schema.String),
  active: opt(Schema.Boolean),
  selected: opt(Schema.Boolean),
  pinned: opt(Schema.Boolean),
  openerTabId: opt(Schema.Int),
});

const UpdateProperties = Schema.Struct({
  url: opt(Schema.String),
  active: opt(Schema.Boolean),
  highlighted: opt(Schema.Boolean),
  selected: opt(Schema.Boolean),
  pinned: opt(Schema.Boolean),
  muted: opt(Schema.Boolean),
  openerTabId: opt(Schema.Int),
  autoDiscardable: opt(Schema.Boolean),
});

const MoveProperties = Schema.Struct({ windowId: opt(Schema.Int), index: Schema.Int });
const ReloadProperties = Schema.Struct({ bypassCache: opt(Schema.Boolean) });
const InjectDetails = Schema.Struct({ code: opt(Schema.String), file: opt(Schema.String) });

const GetInfo = Schema.Struct({
  populate: opt(Schema.Boolean),
  windowTypes: opt(Schema.Array(Schema.String)),
});
const WindowCreateData = Schema.Struct({
  url: opt(Schema.Union([Schema.String, Schema.Array(Schema.String)])),
  tabId: opt(Schema.Int),
  left: opt(Schema.Int),
  top: opt(Schema.Int),
  width: opt(Schema.Int),
  height: opt(Schema.Int),
  focused: opt(Schema.Boolean),
  incognito: opt(Schema.Boolean),
  type: opt(Schema.String),
  state: opt(Schema.String),
  setSelfAsOpener: opt(Schema.Boolean),
});
const WindowUpdateInfo = Schema.Struct({
  left: opt(Schema.Int),
  top: opt(Schema.Int),
  width: opt(Schema.Int),
  height: opt(Schema.Int),
  focused: opt(Schema.Boolean),
  drawAttention: opt(Schema.Boolean),
  state: opt(Schema.String),
});

/** A tab as the extensions are told it: `chrome.tabs.Tab`. */
interface TabDetails {
  readonly id: number;
  readonly index: number;
  readonly windowId: number;
  readonly groupId: number;
  readonly highlighted: boolean;
  readonly active: boolean;
  readonly pinned: boolean;
  readonly audible: boolean;
  readonly discarded: boolean;
  readonly autoDiscardable: boolean;
  readonly frozen: boolean;
  readonly mutedInfo: { readonly muted: boolean };
  /** Left out for an extension that may not know them. */
  readonly url?: string;
  readonly title?: string;
  readonly favIconUrl?: string;
  readonly status: "loading" | "complete";
  readonly incognito: boolean;
  readonly width: number;
  readonly height: number;
  readonly selected: boolean;
  readonly lastAccessed: number;
}

/** What `onUpdated` compares of a tab's page. */
interface PageNow {
  readonly url: string;
  readonly title: string;
  readonly discarded: boolean;
  readonly status: "loading" | "complete";
  readonly favIconUrl: string | undefined;
  readonly audible: boolean;
  readonly muted: boolean;
}

/** A tab in the strip, as the last change left it. */
interface Placed {
  readonly tab: HostTab;
  readonly index: number;
  readonly active: boolean;
}

export interface TabsApi {
  /** The shared tab with the id `id`, as `extension` may know it now. */
  readonly details: (id: number, extension: Loaded) => TabDetails | null;
  /** The tab with the id `id`. */
  readonly byId: (id: number) => HostTab | undefined;
  /** The ids of every shared tab. */
  readonly ids: () => ReadonlyArray<number>;
  /** The window `caller` is in: its tab's, its popup's, or the one used last. */
  readonly windowOf: (caller: Caller) => BrowserWindowId | null;
  /** The tab in front of the window the person used last. */
  readonly activeTab: () => HostTab | undefined;
  /** The app's group id `group` as the extensions number it. */
  readonly groupNumber: (group: TabGroupId | null) => number;
  /** The app's group id for the number `number`, if it has one. */
  readonly groupOf: (number: number) => TabGroupId | undefined;
  /** Reads the strip and the windows again, and tells the extensions what changed. */
  readonly changed: () => void;
  /**
   * Has `phases` tell what else changed with the strip: `before` the tabs'
   * own events, `after` them, as Chrome tells a group made before its tabs
   * join it and one gone after they leave.
   */
  readonly watch: (phases: { readonly before: () => void; readonly after: () => void }) => void;
}

/** The tabs of a window that kept their place as others moved around them: the rest moved. */
const keptInPlace = (order: ReadonlyArray<number>): ReadonlySet<number> => {
  // The longest run of tabs whose old places still rise: patience sorting.
  const tails: Array<number> = [];
  const back = new Array<number>(order.length).fill(-1);
  const at: Array<number> = [];
  for (const [index, value] of order.entries()) {
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if ((order[tails[mid] ?? 0] ?? 0) < value) low = mid + 1;
      else high = mid;
    }
    if (low > 0) back[index] = tails[low - 1] ?? -1;
    tails[low] = index;
    at[low] = index;
  }
  const kept = new Set<number>();
  for (let index = tails.at(-1) ?? -1; index >= 0; index = back[index] ?? -1) kept.add(index);
  return kept;
};

export const makeTabsApi = (options: {
  readonly router: Router;
  readonly host: ExtensionHost;
  /** Takes `url`, as an extension named it, to an address of its own or the web's, or refuses it. */
  readonly resolveUrl: (extension: Loaded, url: string) => string;
  /**
   * Whether `extension` may know the address, title and icon of the tab
   * `tab`, at `url`: with the `tabs` permission, access to its site, or the
   * person's press of its button on it (`activeTab`), as Chrome has it.
   */
  readonly sees: (extension: Loaded, tab: number, url: string) => boolean;
  readonly now: () => number;
}): TabsApi => {
  const { router, host } = options;
  /** The address of each tab's icon, and when it was last in front: a tab keeps both as it sleeps. */
  const favicons = new Map<BrowserTabRef, string>();
  const accessed = new Map<BrowserTabRef, number>();
  const pages = new Map<BrowserTabRef, PageNow>();
  const observed = new WeakSet<WebContents>();
  const groupNumbers = new Map<TabGroupId, number>();
  const groupIds = new Map<number, TabGroupId>();
  let groupsMade = 0;

  const groupNumber = (group: TabGroupId | null) => {
    if (group === null) return GROUP_ID_NONE;
    const known = groupNumbers.get(group);
    if (known !== undefined) return known;
    groupsMade += 1;
    groupNumbers.set(group, groupsMade);
    groupIds.set(groupsMade, group);
    return groupsMade;
  };

  /** Every shared tab now, with its place in its window and whether it is in front there. */
  const placed = (): ReadonlyArray<Placed> => {
    const counts = new Map<BrowserWindowId, number>();
    return host
      .tabs()
      .filter(({ page }) => page._tag === "asleep" || !page.contents.isDestroyed())
      .map((tab) => {
        const index = counts.get(tab.window) ?? 0;
        counts.set(tab.window, index + 1);
        return {
          tab,
          index,
          active: host.front(tab.window) === tab.ref,
        };
      });
  };
  const byId = (id: number) => host.tabs().find((tab) => tab.id === id);
  const windowOfTab = (window: BrowserWindowId) =>
    host.windows().find((each) => each.id === window)?.window ?? null;

  const pageOf = ({ ref, page }: HostTab): PageNow => {
    const favIconUrl = favicons.get(ref);
    if (page._tag === "asleep")
      return {
        url: page.url,
        title: page.title,
        discarded: true,
        status: "complete",
        favIconUrl,
        audible: false,
        muted: page.muted,
      };
    const { contents } = page;
    return {
      url: contents.getURL(),
      title: contents.getTitle(),
      discarded: false,
      status: contents.isLoading() ? "loading" : "complete",
      favIconUrl,
      audible: contents.isCurrentlyAudible(),
      muted: contents.isAudioMuted(),
    };
  };

  const detailsOf = ({ tab, index, active }: Placed): TabDetails => {
    const page = pageOf(tab);
    const [width = 0, height = 0] = windowOfTab(tab.window)?.getContentSize() ?? [];
    return {
      id: tab.id,
      index,
      windowId: tab.window,
      groupId: groupNumber(tab.group),
      highlighted: active,
      active,
      pinned: tab.pinned,
      audible: page.audible,
      discarded: page.discarded,
      autoDiscardable: tab.autoDiscardable,
      frozen: false,
      mutedInfo: { muted: page.muted },
      url: page.url,
      title: page.title,
      ...(page.favIconUrl === undefined ? {} : { favIconUrl: page.favIconUrl }),
      status: page.status,
      incognito: false,
      width,
      height,
      selected: active,
      lastAccessed: accessed.get(tab.ref) ?? 0,
    };
  };
  /** `tab` as `extension` may know it. */
  const shownTo = (extension: Loaded, tab: TabDetails): TabDetails => {
    if (tab.url !== undefined && options.sees(extension, tab.id, tab.url)) return tab;
    const { url: _url, title: _title, favIconUrl: _icon, ...rest } = tab;
    return rest;
  };
  const details = (id: number, extension: Loaded) => {
    const found = placed().find((each) => each.tab.id === id);
    return found === undefined ? null : shownTo(extension, detailsOf(found));
  };
  const tabDetails = (id: number) => {
    const found = placed().find((each) => each.tab.id === id);
    if (found === undefined) refuse(`No tab with id: ${id}.`);
    return found;
  };

  const windowOf = (caller: Caller): BrowserWindowId | null => {
    if (caller._tag === "frame") {
      const tab = host.tabs().find((each) => each.id === caller.contents.id);
      if (tab !== undefined) return tab.window;
      const view = host.windowOfView(caller.contents);
      if (view !== null) return view;
    }
    return host.lastFocused();
  };
  /** The window an extension names: `WINDOW_ID_CURRENT` is the caller's. */
  const windowNamed = (caller: Caller, id: number): BrowserWindowId | null =>
    id === WINDOW_ID_CURRENT
      ? windowOf(caller)
      : (host.windows().find((each) => each.id === id)?.id ?? null);
  const activeTab = () => {
    const window = host.lastFocused();
    const front = window === null ? null : host.front(window);
    return host.tabs().find((tab) => tab.ref === front);
  };
  /** The tab an extension names, or, with none named, the active one of the caller's window. */
  const tabNamed = (caller: Caller, id: number | undefined): HostTab => {
    if (id !== undefined) return tabDetails(id).tab;
    const window = windowOf(caller);
    const front = window === null ? null : host.front(window);
    const tab = host.tabs().find((each) => each.ref === front);
    if (tab === undefined) refuse("No active tab.");
    return tab;
  };

  /** The window `id`, with its tabs as `populate`'s extension may know them. */
  const windowDetails = (id: BrowserWindowId, populate: Loaded | null) => {
    const window = windowOfTab(id);
    const open = window !== null && !window.isDestroyed();
    const bounds = open ? window.getBounds() : { x: 0, y: 0, width: 0, height: 0 };
    const state = !open
      ? "minimized"
      : window.isFullScreen()
        ? "fullscreen"
        : window.isMinimized()
          ? "minimized"
          : window.isMaximized()
            ? "maximized"
            : "normal";
    return {
      id,
      focused: open && window.isFocused(),
      top: bounds.y,
      left: bounds.x,
      width: bounds.width,
      height: bounds.height,
      incognito: false,
      type: "normal",
      state,
      alwaysOnTop: open && window.isAlwaysOnTop(),
      ...(populate === null
        ? {}
        : {
            tabs: placed()
              .filter((each) => each.tab.window === id)
              .map((each) => shownTo(populate, detailsOf(each))),
          }),
    };
  };

  const query = (caller: Caller, info: typeof QueryInfo.Type): ReadonlyArray<TabDetails> => {
    const current = info.currentWindow === undefined ? null : windowOf(caller);
    const last = info.lastFocusedWindow === undefined ? null : host.lastFocused();
    const urls =
      info.url === undefined ? null : typeof info.url === "string" ? [info.url] : info.url;
    return placed()
      .map((each) => shownTo(caller.extension, detailsOf(each)))
      .filter(
        (tab) =>
          (info.active === undefined || tab.active === info.active) &&
          (info.pinned === undefined || tab.pinned === info.pinned) &&
          (info.audible === undefined || tab.audible === info.audible) &&
          (info.muted === undefined || tab.mutedInfo.muted === info.muted) &&
          (info.highlighted === undefined || tab.highlighted === info.highlighted) &&
          (info.discarded === undefined || tab.discarded === info.discarded) &&
          (info.frozen === undefined || tab.frozen === info.frozen) &&
          (info.autoDiscardable === undefined || tab.autoDiscardable === info.autoDiscardable) &&
          (info.currentWindow === undefined || (tab.windowId === current) === info.currentWindow) &&
          (info.lastFocusedWindow === undefined ||
            (tab.windowId === last) === info.lastFocusedWindow) &&
          (info.status === undefined || tab.status === info.status) &&
          (info.title === undefined ||
            (tab.title !== undefined && titleMatches(info.title, tab.title))) &&
          (urls === null || (tab.url !== undefined && anyMatches(urls, tab.url))) &&
          (info.groupId === undefined || tab.groupId === info.groupId) &&
          (info.windowId === undefined ||
            (info.windowId === WINDOW_ID_CURRENT
              ? tab.windowId === windowOf(caller)
              : tab.windowId === info.windowId)) &&
          (info.windowType === undefined || info.windowType === "normal") &&
          (info.index === undefined || tab.index === info.index),
      );
  };

  /** Opens a tab as `chrome.tabs.create` asks, and answers it as the extensions see it. */
  const create = async (caller: Caller, asked: typeof CreateProperties.Type) => {
    const url = asked.url === undefined ? null : options.resolveUrl(caller.extension, asked.url);
    const window = asked.windowId === undefined ? null : windowNamed(caller, asked.windowId);
    if (asked.windowId !== undefined && window === null)
      refuse(`No window with id: ${asked.windowId}.`);
    const { id } = await host.openTab({
      url,
      active: asked.active ?? asked.selected ?? true,
      window,
      // With no index, last of its window, as Chromium's `OpenTabHelper` puts it.
      index: asked.index ?? "last",
    });
    const tab = byId(id);
    if (tab !== undefined && asked.pinned === true)
      host.command({ _tag: "pin", tab: tab.ref, pinned: true }, tab.window);
    // Told as it opened, through the strip's change.
    changed();
    const now = details(id, caller.extension);
    if (now === null) refuse("The tab was closed.");
    return now;
  };

  const navigate = (caller: Caller, tab: HostTab, url: string) => {
    const resolved = options.resolveUrl(caller.extension, url);
    host.navigate(tab, resolved);
  };

  const handle = router.handle;
  handle("tabs.get", {
    args: Schema.Tuple([Schema.Int]),
    run: (caller, [id]) => shownTo(caller.extension, detailsOf(tabDetails(id))),
  });
  handle("tabs.getCurrent", {
    args: Schema.Tuple([]),
    run: (caller) =>
      caller._tag === "frame"
        ? (details(caller.contents.id, caller.extension) ?? undefined)
        : undefined,
  });
  handle("tabs.query", {
    args: Schema.Tuple([opt(QueryInfo)]),
    run: (caller, [info]) => query(caller, info ?? {}),
  });
  handle("tabs.create", {
    args: Schema.Tuple([opt(CreateProperties)]),
    run: (caller, [asked]) => create(caller, asked ?? {}),
  });
  handle("tabs.duplicate", {
    args: Schema.Tuple([Schema.Int]),
    run: async (caller, [id]) => {
      const { tab, index } = tabDetails(id);
      const url = urlOf(tab);
      return await create(caller, {
        windowId: tab.window,
        index: index + 1,
        ...(url === "" ? {} : { url }),
        active: true,
      });
    },
  });
  handle("tabs.update", {
    args: Schema.Union([
      Schema.Tuple([Schema.Int, opt(UpdateProperties)]),
      Schema.Tuple([opt(UpdateProperties)]),
    ]),
    run: (caller, args) => {
      const [first, second] = args;
      const tab = tabNamed(caller, typeof first === "number" ? first : undefined);
      const asked = (typeof first === "number" ? second : first) ?? {};
      if (asked.url !== undefined) navigate(caller, tab, asked.url);
      if (asked.muted !== undefined)
        host.command({ _tag: "mute", tab: tab.ref, muted: asked.muted }, tab.window);
      if (asked.pinned !== undefined)
        host.command({ _tag: "pin", tab: tab.ref, pinned: asked.pinned }, tab.window);
      if (asked.autoDiscardable !== undefined)
        host.setAutoDiscardable(tab.ref, asked.autoDiscardable);
      if (asked.active === true || asked.highlighted === true || asked.selected === true)
        host.bringToFront(tab.ref);
      changed();
      return details(tab.id, caller.extension) ?? undefined;
    },
  });
  handle("tabs.move", {
    args: Schema.Tuple([TabIds, MoveProperties]),
    run: (caller, [ids, asked]) => {
      const tabs = (typeof ids === "number" ? [ids] : ids).map((id) => tabDetails(id).tab);
      const window = asked.windowId === undefined ? null : windowNamed(caller, asked.windowId);
      if (asked.windowId !== undefined && window === null)
        refuse(`No window with id: ${asked.windowId}.`);
      for (const [offset, tab] of tabs.entries()) {
        const into = window ?? tab.window;
        const last = host.tabs().filter((each) => each.window === into).length;
        const index = asked.index === -1 ? last : asked.index + offset;
        if (into === tab.window)
          host.command({ _tag: "move", tab: tab.ref, index, group: tab.group }, tab.window);
        else host.command({ _tag: "moveToWindow", tab: tab.ref, to: into, index }, tab.window);
      }
      changed();
      const moved = tabs.flatMap((tab) => details(tab.id, caller.extension) ?? []);
      return typeof ids === "number" ? moved[0] : moved;
    },
  });
  handle("tabs.reload", {
    args: Schema.Union([
      Schema.Tuple([Schema.Int, opt(ReloadProperties)]),
      Schema.Tuple([opt(ReloadProperties)]),
    ]),
    run: (caller, args) => {
      const [first, second] = args;
      const tab = tabNamed(caller, typeof first === "number" ? first : undefined);
      const asked = (typeof first === "number" ? second : first) ?? {};
      host.command(
        { _tag: "reload", tab: tab.ref, skipCache: asked.bypassCache === true },
        tab.window,
      );
    },
  });
  handle("tabs.remove", {
    args: Schema.Tuple([TabIds]),
    run: (_caller, [ids]) => {
      const tabs = (typeof ids === "number" ? [ids] : ids).map((id) => tabDetails(id).tab);
      for (const tab of tabs) host.closeTab(tab.ref);
    },
  });
  for (const way of ["back", "forward"] as const)
    handle(way === "back" ? "tabs.goBack" : "tabs.goForward", {
      args: Schema.Tuple([opt(Schema.Int)]),
      run: (caller, [id]) => {
        const tab = tabNamed(caller, id);
        const { page } = tab;
        const goes =
          page._tag === "asleep"
            ? way === "back"
              ? page.canGoBack
              : page.canGoForward
            : way === "back"
              ? page.contents.navigationHistory.canGoBack()
              : page.contents.navigationHistory.canGoForward();
        if (!goes) refuse(`Cannot find a next page in history.`);
        host.command({ _tag: way, tab: tab.ref }, tab.window);
      },
    });
  handle("tabs.highlight", {
    args: Schema.Tuple([
      Schema.Struct({
        windowId: opt(Schema.Int),
        tabs: Schema.Union([Schema.Int, Schema.Array(Schema.Int)]),
      }),
    ]),
    run: (caller, [asked]) => {
      const window =
        asked.windowId === undefined ? windowOf(caller) : windowNamed(caller, asked.windowId);
      if (window === null) refuse("No current window.");
      const indexes = typeof asked.tabs === "number" ? [asked.tabs] : asked.tabs;
      const inWindow = placed().filter((each) => each.tab.window === window);
      const first = inWindow.find((each) => each.index === indexes[0]);
      if (first === undefined) refuse(`No tab at index: ${indexes[0] ?? -1}.`);
      host.bringToFront(first.tab.ref);
      changed();
      return windowDetails(window, caller.extension);
    },
  });
  handle("tabs.getZoom", {
    args: Schema.Tuple([opt(Schema.Int)]),
    run: (caller, [id]) => tabNamed(caller, id).zoom,
  });
  handle("tabs.setZoom", {
    args: Schema.Union([Schema.Tuple([Schema.Int, Schema.Finite]), Schema.Tuple([Schema.Finite])]),
    run: async (caller, args) => {
      const [first, second] = args;
      const tab = tabNamed(caller, second === undefined ? undefined : first);
      const factor = second ?? first;
      // 0 is the browser's default; Chrome takes 0.25 to 5 otherwise.
      if (factor !== 0 && (factor < 0.25 || factor > 5)) refuse("Zoom value is out of range.");
      (await host.wake(tab.ref)).setZoomFactor(factor === 0 ? 1 : factor);
    },
  });
  // Manifest V2's own.
  handle("tabs.getAllInWindow", {
    args: Schema.Tuple([opt(Schema.Int)]),
    run: (caller, [id]) => {
      const window = windowNamed(caller, id ?? WINDOW_ID_CURRENT);
      return placed()
        .filter((each) => each.tab.window === window)
        .map((each) => shownTo(caller.extension, detailsOf(each)));
    },
  });
  handle("tabs.getSelected", {
    args: Schema.Tuple([opt(Schema.Int)]),
    run: (caller, [id]) => {
      const window = windowNamed(caller, id ?? WINDOW_ID_CURRENT);
      const found = placed().find((each) => each.tab.window === window && each.active);
      return found === undefined ? undefined : shownTo(caller.extension, detailsOf(found));
    },
  });
  handle("tabs.insertCSS", {
    args: Schema.Union([Schema.Tuple([Schema.Int, InjectDetails]), Schema.Tuple([InjectDetails])]),
    run: async (caller, args) => {
      const [first, second] = args;
      const tab = tabNamed(caller, typeof first === "number" ? first : undefined);
      const asked = typeof first === "number" ? second : first;
      if (asked?.code !== undefined) await (await host.wake(tab.ref)).insertCSS(asked.code);
    },
  });

  handle("windows.get", {
    args: Schema.Tuple([Schema.Int, opt(GetInfo)]),
    run: (caller, [id, info]) => {
      const window = windowNamed(caller, id);
      if (window === null) refuse(`No window with id: ${id}.`);
      return windowDetails(window, info?.populate === true ? caller.extension : null);
    },
  });
  handle("windows.getCurrent", {
    args: Schema.Tuple([opt(GetInfo)]),
    run: (caller, [info]) => {
      const window = windowOf(caller);
      if (window === null) refuse("No current window.");
      return windowDetails(window, info?.populate === true ? caller.extension : null);
    },
  });
  handle("windows.getLastFocused", {
    args: Schema.Tuple([opt(GetInfo)]),
    run: (caller, [info]) => {
      const window = host.lastFocused();
      if (window === null) refuse("No last-focused window.");
      return windowDetails(window, info?.populate === true ? caller.extension : null);
    },
  });
  handle("windows.getAll", {
    args: Schema.Tuple([opt(GetInfo)]),
    run: (caller, [info]) =>
      host
        .windows()
        .map((each) => windowDetails(each.id, info?.populate === true ? caller.extension : null)),
  });
  handle("windows.create", {
    args: Schema.Tuple([opt(WindowCreateData)]),
    run: async (caller, [asked = {}]) => {
      if (asked.incognito === true) refuse("Incognito mode is disabled.");
      const urls = (
        asked.url === undefined ? [] : typeof asked.url === "string" ? [asked.url] : asked.url
      ).map((url) => options.resolveUrl(caller.extension, url));
      if (asked.tabId !== undefined) {
        const { tab } = tabDetails(asked.tabId);
        host.command({ _tag: "moveToWindow", tab: tab.ref, to: null }, tab.window);
        changed();
        const moved = host.tabs().find((each) => each.ref === tab.ref);
        if (moved === undefined) refuse("The tab was closed.");
        return windowDetails(moved.window, caller.extension);
      }
      const window = await host.openWindow({ urls, focused: asked.focused !== false });
      changed();
      const opened = windowOfTab(window);
      if (opened !== null) placeWindow(opened, asked);
      return windowDetails(window, caller.extension);
    },
  });
  handle("windows.update", {
    args: Schema.Tuple([Schema.Int, WindowUpdateInfo]),
    run: (caller, [id, asked]) => {
      const window = windowNamed(caller, id);
      if (window === null) refuse(`No window with id: ${id}.`);
      const open = windowOfTab(window);
      if (open === null || open.isDestroyed()) {
        // A window put away comes back as its tab in front is shown.
        const front = host.front(window);
        const tab = host.tabs().find((each) => each.ref === front);
        if (asked.focused === true && tab !== undefined)
          host.command({ _tag: "show", tab: tab.ref }, window);
        return windowDetails(window, null);
      }
      placeWindow(open, asked);
      if (asked.focused === true) {
        if (open.isMinimized()) open.restore();
        open.focus();
      }
      if (asked.focused === false) open.blur();
      if (asked.drawAttention !== undefined) open.flashFrame(asked.drawAttention);
      return windowDetails(window, null);
    },
  });
  handle("windows.remove", {
    args: Schema.Tuple([Schema.Int]),
    run: (caller, [id]) => {
      const window = windowNamed(caller, id);
      if (window === null) refuse(`No window with id: ${id}.`);
      for (const tab of host.tabs().filter((each) => each.window === window))
        host.closeTab(tab.ref);
    },
  });

  /** Places `window` as an extension asks: its state, then its bounds. */
  const placeWindow = (
    window: BrowserWindow,
    asked: {
      readonly state?: string | undefined;
      readonly left?: number | undefined;
      readonly top?: number | undefined;
      readonly width?: number | undefined;
      readonly height?: number | undefined;
    },
  ) => {
    switch (asked.state) {
      case "maximized":
        window.maximize();
        break;
      case "minimized":
        window.minimize();
        break;
      case "fullscreen":
      case "locked-fullscreen":
        window.setFullScreen(true);
        break;
      case "normal":
        if (window.isFullScreen()) window.setFullScreen(false);
        if (window.isMinimized() || window.isMaximized()) window.restore();
        break;
      default:
        break;
    }
    if (
      asked.left === undefined &&
      asked.top === undefined &&
      asked.width === undefined &&
      asked.height === undefined
    )
      return;
    const now = window.getBounds();
    window.setBounds({
      x: asked.left ?? now.x,
      y: asked.top ?? now.y,
      width: Math.max(asked.width ?? now.width, 50),
      height: Math.max(asked.height ?? now.height, 50),
    });
  };

  // ---------------------------------------------------------------------------
  // What the extensions hear

  const emitAll = (name: string, ...args: ReadonlyArray<unknown>) => router.emit(name, () => args);
  /** What of a tab's page an extension that may not know its address is not told of it either. */
  const PRIVATE_CHANGES: ReadonlyArray<string> = ["url", "title", "favIconUrl"];
  /** `tabs.onUpdated` for `tab`, as each extension may know of `change`; none for one left nothing. */
  const updated = (tab: TabDetails, change: Readonly<Record<string, unknown>>) =>
    router.emit("tabs.onUpdated", (extension) => {
      if (tab.url !== undefined && options.sees(extension, tab.id, tab.url))
        return [tab.id, change, tab];
      const left = Object.fromEntries(
        Object.entries(change).filter(([key]) => !PRIVATE_CHANGES.includes(key)),
      );
      return Object.keys(left).length === 0 ? null : [tab.id, left, shownTo(extension, tab)];
    });

  /** What each tab's page last showed, to tell only what changes. */
  const pageChanged = (ref: BrowserTabRef) => {
    const found = placed().find((each) => each.tab.ref === ref);
    const before = pages.get(ref);
    if (found === undefined || before === undefined) return;
    const now = pageOf(found.tab);
    pages.set(ref, now);
    const change: Record<string, unknown> = {};
    if (now.discarded !== before.discarded) change.discarded = now.discarded;
    if (now.status !== before.status) change.status = now.status;
    if (now.url !== before.url) change.url = now.url;
    if (now.title !== before.title) change.title = now.title;
    if (now.favIconUrl !== before.favIconUrl) change.favIconUrl = now.favIconUrl;
    if (now.audible !== before.audible) change.audible = now.audible;
    if (now.muted !== before.muted) change.mutedInfo = { muted: now.muted };
    if (Object.keys(change).length > 0) updated(detailsOf(found), change);
  };
  const observe = ({ ref, page }: HostTab) => {
    if (page._tag === "asleep" || observed.has(page.contents)) return;
    const { contents } = page;
    observed.add(contents);
    const update = () => {
      if (!contents.isDestroyed()) pageChanged(ref);
    };
    contents.on("page-title-updated", update);
    contents.on("did-start-loading", update);
    contents.on("did-stop-loading", update);
    contents.on("did-navigate", update);
    contents.on("did-navigate-in-page", update);
    contents.on("audio-state-changed", update);
    contents.on("page-favicon-updated", (_event, icons) => {
      const icon = icons[0];
      if (icon === undefined) favicons.delete(ref);
      else favicons.set(ref, icon);
      update();
    });
  };

  /** The strip as the extensions last heard it. */
  let told = new Map<BrowserTabRef, Placed>();
  let toldWindows = new Set<BrowserWindowId>();
  let toldFocus: number = WINDOW_ID_NONE;
  /** The windows whose moves and resizes the extensions hear of. */
  const bounded = new WeakSet<BrowserWindow>();

  const focusedNow = () =>
    host
      .windows()
      .find((each) => each.window !== null && !each.window.isDestroyed() && each.window.isFocused())
      ?.id ?? WINDOW_ID_NONE;

  const watchers: Array<{ readonly before: () => void; readonly after: () => void }> = [];
  function changed() {
    const now = new Map(placed().map((each) => [each.tab.ref, each]));
    const windows = new Set(host.windows().map((each) => each.id));
    for (const id of windows) {
      if (toldWindows.has(id)) continue;
      emitAll("windows.onCreated", windowDetails(id, null));
    }
    for (const each of host.windows()) {
      const window = each.window;
      if (window === null || window.isDestroyed() || bounded.has(window)) continue;
      bounded.add(window);
      const moved = () => emitAll("windows.onBoundsChanged", windowDetails(each.id, null));
      window.on("resized", moved);
      window.on("moved", moved);
    }
    for (const [ref, each] of now) {
      observe(each.tab);
      const before = told.get(ref);
      if (before !== undefined) {
        if (before.tab.id !== each.tab.id) emitAll("tabs.onReplaced", each.tab.id, before.tab.id);
        if (before.tab.page._tag !== each.tab.page._tag) pageChanged(ref);
        continue;
      }
      pages.set(ref, pageOf(each.tab));
      const tab = detailsOf(each);
      router.emit("tabs.onCreated", (extension) => [shownTo(extension, tab)]);
    }
    for (const watcher of watchers) watcher.before();
    // Between windows: detached from the old, attached to the new.
    for (const [ref, each] of now) {
      const before = told.get(ref);
      if (before === undefined || before.tab.window === each.tab.window) continue;
      const { id } = each.tab;
      emitAll("tabs.onDetached", id, { oldWindowId: before.tab.window, oldPosition: before.index });
      emitAll("tabs.onAttached", id, { newWindowId: each.tab.window, newPosition: each.index });
    }
    // Within a window: the tabs that moved, not those that shifted as they did.
    for (const window of windows) {
      const stayed = [...now.values()].filter((each) => {
        const before = told.get(each.tab.ref);
        return each.tab.window === window && before !== undefined && before.tab.window === window;
      });
      const olds = stayed.map((each) => told.get(each.tab.ref)?.index ?? 0);
      const kept = keptInPlace(olds);
      for (const [at, each] of stayed.entries()) {
        const before = told.get(each.tab.ref);
        if (kept.has(at) || before === undefined || before.index === each.index) continue;
        emitAll("tabs.onMoved", each.tab.id, {
          windowId: window,
          fromIndex: before.index,
          toIndex: each.index,
        });
      }
    }
    for (const [ref, each] of now) {
      const before = told.get(ref);
      if (before === undefined) continue;
      const change: Record<string, unknown> = {};
      if (before.tab.pinned !== each.tab.pinned) change.pinned = each.tab.pinned;
      if (before.tab.group !== each.tab.group) change.groupId = groupNumber(each.tab.group);
      if (before.tab.autoDiscardable !== each.tab.autoDiscardable)
        change.autoDiscardable = each.tab.autoDiscardable;
      if (Object.keys(change).length > 0) updated(detailsOf(each), change);
    }
    for (const [ref, each] of now) {
      const before = told.get(ref);
      if (before === undefined || before.tab.zoom === each.tab.zoom) continue;
      emitAll("tabs.onZoomChange", {
        tabId: each.tab.id,
        oldZoomFactor: before.tab.zoom,
        newZoomFactor: each.tab.zoom,
        zoomSettings: { mode: "automatic", scope: "per-origin" },
      });
    }
    for (const [ref, each] of now) {
      const before = told.get(ref);
      const { id } = each.tab;
      if (
        !each.active ||
        (before !== undefined && before.active && before.tab.window === each.tab.window)
      )
        continue;
      accessed.set(ref, options.now());
      emitAll("tabs.onActivated", { tabId: id, windowId: each.tab.window });
      emitAll("tabs.onHighlighted", { tabIds: [id], windowId: each.tab.window });
    }
    for (const [ref, before] of told) {
      if (now.has(ref)) continue;
      pages.delete(ref);
      favicons.delete(ref);
      accessed.delete(ref);
      emitAll("tabs.onRemoved", before.tab.id, {
        windowId: before.tab.window,
        isWindowClosing: !windows.has(before.tab.window),
      });
    }
    for (const watcher of watchers) watcher.after();
    for (const id of toldWindows) if (!windows.has(id)) emitAll("windows.onRemoved", id);
    const focus = focusedNow();
    if (focus !== toldFocus) emitAll("windows.onFocusChanged", focus);
    told = now;
    toldWindows = windows;
    toldFocus = focus;
  }
  // The person moving between the app's windows and others changes which is focused.
  app.on("browser-window-focus", changed);
  app.on("browser-window-blur", () => queueMicrotask(changed));

  return {
    details,
    byId,
    ids: () => host.tabs().map((tab) => tab.id),
    windowOf,
    activeTab,
    groupNumber,
    groupOf: (number) => groupIds.get(number),
    changed,
    watch: (phases) => {
      watchers.push(phases);
    },
  };
};
