// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserExtensionId } from "@j3-bots/contracts";
import type { BrowserWindowId } from "@j3-bots/desktop-bridge";
import * as Schema from "effect/Schema";
import type { ExtensionHost, Loaded } from "./loaded.ts";
import { type Caller, refuse, type Router } from "./router.ts";
import type { TabsApi } from "./tabs.ts";

// `chrome.sidePanel` (decision 0178): an extension's page in a panel beside
// the tab in front, which the browser's window draws (`sidePanelViews.ts`).
// What each extension set is kept as Chromium's `SidePanelService` keeps it
// (**Read** in Chromium 87d3d72, `side_panel_service.cc`): options for every
// tab and for one tab, over its manifest's `side_panel.default_path`, and
// whether a press of its button opens the panel.
//
// What shows in a window: the panel opened on its tab in front for that tab
// alone, else the one opened in the window, for every tab where its
// extension has not turned it off, as that tab's own when it has one. A
// panel stays open across the tabs, hidden where it may not show, until the
// person or its extension closes it.

const WINDOW_ID_CURRENT = -2;

const PanelOptions = Schema.Struct({
  tabId: Schema.optional(Schema.Int),
  path: Schema.optional(Schema.String),
  enabled: Schema.optional(Schema.Boolean),
});
const Where = Schema.Struct({
  tabId: Schema.optional(Schema.Int),
  windowId: Schema.optional(Schema.Int),
});

/** What an extension set of its panel, for every tab or one; what it left out is not set. */
interface Options {
  readonly path?: string | undefined;
  readonly enabled?: boolean | undefined;
}

/** A panel the browser's window shows: an extension's page, for every tab or one tab's own. */
export interface ShownPanel {
  readonly extension: Loaded;
  /** The page's address. */
  readonly url: string;
  /** Which panel it is, so its page stays as long as it does: the window's, or a tab's. */
  readonly key: string;
}

/** A panel open now, as its extension hears of it opening and closing. */
interface OpenPanel {
  readonly extension: BrowserExtensionId;
  readonly window: BrowserWindowId;
  readonly tab: number | null;
  readonly path: string;
}

export interface SidePanelApi {
  /** The panel `window` shows on its tab in front, if any. */
  readonly shown: (window: BrowserWindowId) => ShownPanel | null;
  /** The extensions whose panel may show on the tab in front of `window`, for the panel's menu. */
  readonly choices: (window: BrowserWindowId) => ReadonlyArray<BrowserExtensionId>;
  /** Whether a press of `extension`'s button on the tab `tab` opens or closes its panel. */
  readonly pressToggles: (extension: Loaded, tab: number) => boolean;
  /** The person opens `extension`'s panel in `window`, or closes it there when it shows. */
  readonly toggle: (extension: Loaded, window: BrowserWindowId) => void;
  /** The person picks `extension`'s panel in `window`'s panel menu, or closes the panel (`null`). */
  readonly choose: (window: BrowserWindowId, extension: BrowserExtensionId | null) => void;
  /** The tab `tab` closed: its own panels and options are gone. */
  readonly tabClosed: (tab: number) => void;
  /** The browser's tabs or windows changed: a panel of a window gone is closed. */
  readonly changed: () => void;
  readonly forget: (extension: BrowserExtensionId) => void;
}

export const makeSidePanelApi = (options: {
  readonly router: Router;
  readonly host: ExtensionHost;
  readonly tabs: TabsApi;
  /** The extension `id`, while it is loaded. */
  readonly loaded: (id: BrowserExtensionId) => Loaded | undefined;
  /** The extensions loaded now. */
  readonly all: () => ReadonlyArray<Loaded>;
  /** What a window shows of the panels changed. */
  readonly changed: () => void;
}): SidePanelApi => {
  const { router, host, tabs } = options;
  /** What each extension set for every tab (`null`) and for each tab. */
  const set = new Map<BrowserExtensionId, Map<number | null, Options>>();
  /** The extensions whose button opens their panel. */
  const onPress = new Set<BrowserExtensionId>();
  /** The panel opened in each window, for every tab. */
  const inWindow = new Map<BrowserWindowId, BrowserExtensionId>();
  /** The panel opened on each tab, for it alone. */
  const onTab = new Map<number, BrowserExtensionId>();
  /** What was open as the extensions last heard. */
  let told = new Map<string, OpenPanel>();

  const manifestPath = (extension: Loaded) => extension.manifest.side_panel?.default_path;
  /** Chromium's `GetOptions`: the tab's own, else those for every tab, else the manifest's. */
  const optionsOf = (extension: Loaded, tab: number | null): Options => {
    const of = set.get(extension.id);
    const own = tab === null ? undefined : of?.get(tab);
    return own ?? of?.get(null) ?? { path: manifestPath(extension), enabled: true };
  };
  const usable = (each: Options) => each.path !== undefined && each.enabled !== false;
  /** It has a panel of `tab`'s own that may show. */
  const tabsOwn = (extension: Loaded, tab: number) => {
    const own = set.get(extension.id)?.get(tab);
    return own !== undefined && usable(own);
  };
  const forEveryTab = (extension: Loaded) => usable(optionsOf(extension, null));
  /** It has a panel that may show on `tab`: its own, or the one for every tab. */
  const mayShowOn = (extension: Loaded, tab: number | null) =>
    tab === null ? forEveryTab(extension) : usable(optionsOf(extension, tab));

  const windowOfTab = (tab: number) => tabs.byId(tab)?.window ?? null;
  const frontOf = (window: BrowserWindowId) => {
    const front = host.front(window);
    return host.tabs().find((tab) => tab.ref === front)?.contents.id ?? null;
  };
  const urlOf = (extension: Loaded, path: string) =>
    URL.parse(path.replace(/^\/+/, ""), extension.url)?.href ?? null;

  /** Each panel open now, by the panel it is. */
  const openNow = () => {
    const open = new Map<string, OpenPanel>();
    for (const [window, id] of inWindow) {
      const extension = options.loaded(id);
      const path = extension === undefined ? undefined : optionsOf(extension, null).path;
      if (path !== undefined)
        open.set(`${id}|window:${window}`, { extension: id, window, tab: null, path });
    }
    for (const [tab, id] of onTab) {
      const extension = options.loaded(id);
      const window = windowOfTab(tab);
      const path = extension === undefined ? undefined : set.get(id)?.get(tab)?.path;
      if (path !== undefined && window !== null)
        open.set(`${id}|tab:${tab}`, { extension: id, window, tab, path });
    }
    return open;
  };

  /** Tells each extension of its panels opened and closed since, and has the windows draw them again. */
  const settle = () => {
    // A panel that may no longer show anywhere it was opened is closed.
    for (const [window, id] of inWindow) {
      const extension = options.loaded(id);
      if (
        extension === undefined ||
        !host.windows().some((each) => each.id === window) ||
        (!forEveryTab(extension) && !tabsOwnAnywhere(extension, window))
      )
        inWindow.delete(window);
    }
    for (const [tab, id] of onTab) {
      const extension = options.loaded(id);
      if (extension === undefined || !tabsOwn(extension, tab)) onTab.delete(tab);
    }
    const now = openNow();
    for (const [key, panel] of told)
      if (!now.has(key)) router.emit("sidePanel.onClosed", () => [infoOf(panel)], panel.extension);
    for (const [key, panel] of now)
      if (!told.has(key)) router.emit("sidePanel.onOpened", () => [infoOf(panel)], panel.extension);
    told = now;
    options.changed();
  };
  const tabsOwnAnywhere = (extension: Loaded, window: BrowserWindowId) =>
    host.tabs().some((tab) => tab.window === window && tabsOwn(extension, tab.contents.id));
  const infoOf = (panel: OpenPanel) => ({
    path: panel.path,
    windowId: panel.window,
    ...(panel.tab === null ? {} : { tabId: panel.tab }),
  });

  const shown = (window: BrowserWindowId): ShownPanel | null => {
    const tab = frontOf(window);
    const own = tab === null ? undefined : onTab.get(tab);
    const ownExtension = own === undefined ? undefined : options.loaded(own);
    if (ownExtension !== undefined && tab !== null && tabsOwn(ownExtension, tab))
      return panelOf(ownExtension, tab);
    const id = inWindow.get(window);
    const extension = id === undefined ? undefined : options.loaded(id);
    if (extension === undefined) return null;
    // The panel for every tab shows a tab's own where it has one, as Chrome finds it by its extension.
    if (tab !== null && tabsOwn(extension, tab)) return panelOf(extension, tab);
    if (!mayShowOn(extension, tab)) return null;
    const path = optionsOf(extension, null).path;
    const url = path === undefined ? null : urlOf(extension, path);
    return url === null ? null : { extension, url, key: `${extension.id}|window:${window}` };
  };
  const panelOf = (extension: Loaded, tab: number): ShownPanel | null => {
    const path = set.get(extension.id)?.get(tab)?.path;
    const url = path === undefined ? null : urlOf(extension, path);
    return url === null ? null : { extension, url, key: `${extension.id}|tab:${tab}` };
  };

  /** Opens `extension`'s panel in `window`, on its tab in front: that tab's own where it has one. */
  const openIn = (extension: Loaded, window: BrowserWindowId) => {
    const tab = frontOf(window);
    if (tab !== null && tabsOwn(extension, tab) && !forEveryTab(extension))
      onTab.set(tab, extension.id);
    else inWindow.set(window, extension.id);
  };
  const closeIn = (window: BrowserWindowId) => {
    const tab = frontOf(window);
    inWindow.delete(window);
    if (tab !== null) onTab.delete(tab);
  };

  const windowNamed = (caller: Caller, id: number): BrowserWindowId => {
    const window =
      id === WINDOW_ID_CURRENT
        ? tabs.windowOf(caller)
        : (host.windows().find((each) => each.id === id)?.id ?? null);
    if (window === null) refuse(`No window with id: ${id}.`);
    return window;
  };
  /** The window of the tab `tab`, which must be the one `window` names when it names one. */
  const tabIn = (caller: Caller, tab: number, window: number | undefined) => {
    const found = tabs.byId(tab);
    if (found === undefined) refuse(`No tab with id: ${tab}.`);
    if (window !== undefined && windowNamed(caller, window) !== found.window)
      refuse("The specified tab does not belong to the specified window.");
    return found.window;
  };

  const permission = "sidePanel";
  router.handle("sidePanel.setOptions", {
    permission,
    args: Schema.Tuple([PanelOptions]),
    run: (caller, [asked]) => {
      const { extension } = caller;
      const tab = asked.tabId ?? null;
      if (tab !== null && tabs.byId(tab) === undefined) refuse(`No tab with id: ${tab}.`);
      if (asked.path !== undefined) {
        const url = urlOf(extension, asked.path);
        if (url === null || !url.startsWith(extension.url))
          refuse(`The path must be one of the extension's own pages.`);
      }
      // Chromium's upsert: what is given replaces what was set, and a first entry is enabled
      // unless it says otherwise; the one for every tab starts from the manifest's.
      const of = set.get(extension.id) ?? new Map<number | null, Options>();
      set.set(extension.id, of);
      const before =
        of.get(tab) ??
        (tab === null ? { path: manifestPath(extension), enabled: true } : { enabled: true });
      of.set(tab, {
        path: asked.path ?? before.path,
        enabled: asked.enabled ?? before.enabled ?? true,
      });
      settle();
    },
  });
  router.handle("sidePanel.getOptions", {
    permission,
    args: Schema.Tuple([Schema.Struct({ tabId: Schema.optional(Schema.Int) })]),
    run: (caller, [asked]) => {
      const tab = asked.tabId ?? null;
      const found = optionsOf(caller.extension, tab);
      return {
        ...(found.path === undefined ? {} : { path: found.path }),
        enabled: found.enabled ?? true,
        ...(tab === null ? {} : { tabId: tab }),
      };
    },
  });
  router.handle("sidePanel.setPanelBehavior", {
    permission,
    args: Schema.Tuple([
      Schema.Struct({ openPanelOnActionClick: Schema.optional(Schema.Boolean) }),
    ]),
    run: (caller, [asked]) => {
      if (asked.openPanelOnActionClick === undefined) return;
      if (asked.openPanelOnActionClick) onPress.add(caller.extension.id);
      else onPress.delete(caller.extension.id);
      options.changed();
    },
  });
  router.handle("sidePanel.getPanelBehavior", {
    permission,
    args: Schema.Tuple([]),
    run: (caller) => ({ openPanelOnActionClick: onPress.has(caller.extension.id) }),
  });
  // The person chooses the side in Chrome's settings; the browser's panel is on the right.
  router.handle("sidePanel.getLayout", {
    permission,
    args: Schema.Tuple([]),
    run: () => ({ side: "right" }),
  });
  router.handle("sidePanel.open", {
    permission,
    gesture: "`sidePanel.open()` may only be called in response to a user gesture.",
    args: Schema.Tuple([Where]),
    run: (caller, [asked]) => {
      const { extension } = caller;
      if (asked.tabId === undefined && asked.windowId === undefined)
        refuse("At least one of `tabId` and `windowId` must be provided");
      if (asked.tabId === undefined) {
        const window = windowNamed(caller, asked.windowId ?? WINDOW_ID_CURRENT);
        if (!forEveryTab(extension)) refuse(`No active side panel for windowId: ${window}`);
        inWindow.set(window, extension.id);
      } else {
        const tab = asked.tabId;
        const window = tabIn(caller, tab, asked.windowId);
        if (!mayShowOn(extension, tab)) refuse(`No active side panel for tabId: ${tab}`);
        // Its own opens on it alone; the one for every tab, in its window.
        if (tabsOwn(extension, tab)) onTab.set(tab, extension.id);
        else inWindow.set(window, extension.id);
      }
      settle();
    },
  });
  router.handle("sidePanel.close", {
    permission,
    args: Schema.Tuple([Where]),
    run: (caller, [asked]) => {
      const { extension } = caller;
      if (asked.tabId === undefined && asked.windowId === undefined)
        refuse("At least one of `tabId` and `windowId` must be provided");
      if (asked.tabId === undefined) {
        const window = windowNamed(caller, asked.windowId ?? WINDOW_ID_CURRENT);
        if (!forEveryTab(extension)) refuse(`No active side panel for windowId: ${window}`);
        if (inWindow.get(window) === extension.id) inWindow.delete(window);
      } else {
        const tab = asked.tabId;
        const window = tabIn(caller, tab, asked.windowId);
        if (!tabsOwn(extension, tab)) refuse(`No active tab-specific side panel for tabId: ${tab}`);
        if (onTab.get(tab) === extension.id) onTab.delete(tab);
        if (inWindow.get(window) === extension.id && frontOf(window) === tab)
          inWindow.delete(window);
      }
      settle();
    },
  });

  return {
    shown,
    choices: (window) => {
      const tab = frontOf(window);
      return options
        .all()
        .filter((extension) => mayShowOn(extension, tab))
        .map((extension) => extension.id);
    },
    pressToggles: (extension, tab) => onPress.has(extension.id) && mayShowOn(extension, tab),
    toggle: (extension, window) => {
      if (shown(window)?.extension.id === extension.id) closeIn(window);
      else openIn(extension, window);
      settle();
    },
    choose: (window, id) => {
      const extension = id === null ? undefined : options.loaded(id);
      if (extension === undefined) closeIn(window);
      else {
        const tab = frontOf(window);
        if (tab !== null) onTab.delete(tab);
        openIn(extension, window);
      }
      settle();
    },
    tabClosed: (tab) => {
      onTab.delete(tab);
      for (const of of set.values()) of.delete(tab);
      settle();
    },
    // Only a panel of a window or tab gone is the extensions' to hear of: which one a window
    // shows the windows read again as they draw.
    changed: () => {
      const now = openNow();
      const windows = new Set(host.windows().map((each) => each.id));
      if ([...told.values()].some((panel) => !windows.has(panel.window)) || now.size !== told.size)
        settle();
    },
    forget: (extension) => {
      set.delete(extension);
      onPress.delete(extension);
      for (const [window, id] of inWindow) if (id === extension) inWindow.delete(window);
      for (const [tab, id] of onTab) if (id === extension) onTab.delete(tab);
      told = new Map([...told].filter(([, panel]) => panel.extension !== extension));
      options.changed();
    },
  };
};
