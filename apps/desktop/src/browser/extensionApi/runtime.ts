// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics globalDate:off -- an event's time is the wall clock's, as Chrome gives it.
import { ExtensionManifest, optionsPageOf } from "@j3-bots/browser/extensions";
import { isActionCommand } from "@j3-bots/desktop-bridge/extensionShortcuts";
import { BrowserExtensionId } from "@j3-bots/contracts";
import type { BrowserWindowId } from "@j3-bots/desktop-bridge";
import type { ExtensionButtons } from "@j3-bots/desktop-bridge/extensions";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { ContextMenuParams, Extension, Session, WebContents } from "electron";
import type { Downloads } from "../downloads.ts";
import type { DrawnMenuEntry } from "../drawnMenu.ts";
import type { HistoryStore } from "../historyStore.ts";
import type { ServerBookmarks } from "../serverBookmarks.ts";
import { makeActionApi } from "./action.ts";
import type { RootTitles } from "./bookmarkTree.ts";
import { makeBookmarksApi } from "./bookmarks.ts";
import { makeBrowsingDataApi } from "./browsingData.ts";
import { makeContextMenusApi } from "./contextMenus.ts";
import { handleCookies } from "./cookies.ts";
import { makeDownloadsApi } from "./downloads.ts";
import { makeHistoryApi } from "./history.ts";
import type { ExtensionHost, Loaded } from "./loaded.ts";
import { handleNativeMessaging } from "./nativeMessaging.ts";
import { makeNotificationsApi } from "./notifications.ts";
import { makePermissions } from "./permissions.ts";
import { makeRouter, refuse } from "./router.ts";
import { makeSidePanelApi, type ShownPanel } from "./sidePanel.ts";
import { makeTabGroupsApi } from "./tabGroups.ts";
import { makeTabsApi } from "./tabs.ts";
import { makeWebNavigationApi } from "./webNavigation.ts";

// J3 Bots' own runtime for the `chrome.*` APIs Electron leaves out
// (decision 0178): the preload that gives an extension's pages and worker
// the APIs, and the main process's side of each, over the browser's own
// tabs and windows (`ExtensionHost`). Electron's own APIs (`runtime`'s
// messaging, `storage`, `scripting`, `declarativeNetRequest` and the rest)
// stay as Electron gives them.

/** The preload's id, under which the session runs it. */
const PRELOAD_ID = "j3-extension-api";

const decodeManifest = Schema.decodeUnknownOption(ExtensionManifest);
/** An id as Electron gives it, a string, as the extensions' own. */
const decodeId = Schema.decodeOption(BrowserExtensionId);

/** The person's own data an extension may read and change: their bookmarks, history and downloads. */
export interface ExtensionData {
  /** The bookmarks, which the server keeps. */
  readonly bookmarks: ServerBookmarks;
  /** The bookmark bar's and the other bookmarks' names, in the browser's language. */
  readonly bookmarkTitles: () => RootTitles;
  readonly history: HistoryStore;
  readonly downloads: Downloads;
  /** The person's ask to keep a dangerous download `extension` asked to keep: answers their yes. */
  readonly confirmKeep: (name: string, extension: Loaded) => Promise<boolean>;
  /** Empties the shared tabs' cache, of `origins` alone, or but `excludeOrigins`. */
  readonly clearCache: (filter: {
    readonly origins?: ReadonlyArray<string>;
    readonly excludeOrigins?: ReadonlyArray<string>;
  }) => Promise<void>;
  /** The history or the downloads changed: the browser's pages read them again. */
  readonly changed: () => void;
}

export interface ExtensionRuntime {
  /** The extensions' toolbar buttons, as they show on the tab `tab` (`extensionTab`). */
  readonly buttons: (tab: number | null) => ExtensionButtons;
  /** The person pressed `extension`'s button, which shows no popup, on the tab `tab`. */
  readonly pressed: (extension: BrowserExtensionId, tab: number) => void;
  /** The person opened `extension`'s popup: it may reach the tab in front (`activeTab`). */
  readonly popupOpened: (extension: BrowserExtensionId) => void;
  /** What the extensions add to the menu of `contents`'s page, for `params`. */
  readonly menuRows: (
    contents: WebContents,
    params: ContextMenuParams,
  ) => ReadonlyArray<DrawnMenuEntry>;
  /** `contents` is a shared tab's page now: the extensions hear of it. */
  readonly tabOpened: (contents: WebContents) => void;
  /** The browser's tabs or windows changed: the extensions hear what changed. */
  readonly changed: () => void;
  /** The extension's side panel `window` shows beside its tab in front, if any (`chrome.sidePanel`). */
  readonly panel: (window: BrowserWindowId) => ShownPanel | null;
  /** The extensions whose side panel may show on the tab in front of `window`. */
  readonly panelChoices: (window: BrowserWindowId) => ReadonlyArray<BrowserExtensionId>;
  /** The person opens `extension`'s side panel in `window`, or closes it there. */
  readonly togglePanel: (extension: BrowserExtensionId, window: BrowserWindowId) => void;
  /** The person picks `extension`'s side panel in `window`'s panel menu, or closes it (`null`). */
  readonly choosePanel: (window: BrowserWindowId, extension: BrowserExtensionId | null) => void;
  /** Whether `extension` listens for its commands (`commands.onCommand`) anywhere. */
  readonly listensForCommands: (extension: BrowserExtensionId) => boolean;
  /**
   * The person pressed the keys of `extension`'s own command `command`, with
   * the tab `tab` in front, or none for a global one pressed elsewhere.
   * `grants`: it may reach that tab (`activeTab`), unless the keys were a
   * media key's.
   */
  readonly commandPressed: (
    extension: BrowserExtensionId,
    command: string,
    tab: number | null,
    grants: boolean,
  ) => void;
}

/** One of an extension's commands, as `commands.getAll` answers it: `shortcut` as the person reads it, or "". */
export interface CommandShown {
  readonly name: string;
  readonly description: string;
  readonly shortcut: string;
}

export const makeExtensionRuntime = (options: {
  readonly shared: Session;
  readonly host: ExtensionHost;
  readonly data: ExtensionData;
  /** The app's folder of data, where a native host's manifest is looked for last. */
  readonly userData: string;
  /** The built preload (`extensionApi.preload.ts`), as a file's path. */
  readonly preload: string;
  /** An extension asked to open its popup: answers whether the browser's window opened it. */
  readonly popupAsked: (extension: BrowserExtensionId) => boolean;
  /** An extension's toolbar button changed. */
  readonly buttonsChanged: () => void;
  /** What a window's side panel shows changed. */
  readonly panelsChanged: () => void;
  /** The extension's commands, with the keys each has now (decision 0179). */
  readonly commandsOf: (extension: BrowserExtensionId) => ReadonlyArray<CommandShown>;
  /** The sites the person allows no extension on, as match patterns (decision 0180). */
  readonly blocked: () => ReadonlyArray<string>;
  /** `extension`'s worker or one of its pages was refused what it asked for, as its errors are to say. */
  readonly refused: (
    extension: BrowserExtensionId,
    from: "worker" | "page",
    message: string,
  ) => void;
  readonly logError: (message: string, cause: unknown) => void;
}): ExtensionRuntime => {
  const { shared, host } = options;
  const now = () => Date.now();

  /** The extensions loaded now, as their manifests read; what each was granted outlasts its loads. */
  const loaded = new Map<BrowserExtensionId, Loaded>();
  const granted = new Map<BrowserExtensionId, Loaded["granted"]>();
  const loadedOf = (extension: Extension) => {
    const id = decodeId(extension.id);
    const manifest = decodeManifest(extension.manifest);
    if (Option.isNone(id) || Option.isNone(manifest)) return;
    const kept = granted.get(id.value) ?? { permissions: new Set<string>() };
    granted.set(id.value, kept);
    loaded.set(id.value, {
      id: id.value,
      url: extension.url,
      folder: extension.path,
      name: extension.name,
      manifest: manifest.value,
      granted: kept,
    });
  };

  const router = makeRouter({ shared, loaded: (id) => loaded.get(id), logError: options.logError });
  const permissions = makePermissions({
    router,
    blocked: options.blocked,
    refused: options.refused,
  });
  /** An address an extension names, resolved against its own origin; refused where a page may not go. */
  const resolveUrl = (extension: Loaded, url: string) => {
    const address = URL.parse(url, extension.url);
    if (
      address === null ||
      address.protocol === "javascript:" ||
      address.protocol === "chrome:" ||
      !host.mayGo(address.href)
    )
      refuse(`Cannot navigate to ${url}.`);
    return address.href;
  };
  const tabs = makeTabsApi({ router, host, resolveUrl, sees: permissions.sees, now });
  const action = makeActionApi({
    router,
    tabs,
    loaded: () => [...loaded.values()],
    popupAsked: (extension) => options.popupAsked(extension.id),
    changed: options.buttonsChanged,
  });
  const menus = makeContextMenusApi({
    router,
    tabs,
    loaded: () => [...loaded.values()],
    invoked: permissions.invoked,
  });
  const groups = makeTabGroupsApi({ router, host, tabs });
  tabs.watch(groups);
  const panels = makeSidePanelApi({
    router,
    host,
    tabs,
    loaded: (id) => loaded.get(id),
    all: () => [...loaded.values()],
    changed: () => {
      options.panelsChanged();
      options.buttonsChanged();
    },
  });
  const notifications = makeNotificationsApi({ router });
  const navigation = makeWebNavigationApi({ router, tabs, now });
  handleCookies({ router, shared, permissions, tabs });
  handleNativeMessaging({ router, userData: options.userData });
  const { data } = options;
  makeBookmarksApi({ router, bookmarks: data.bookmarks, titles: data.bookmarkTitles });
  makeHistoryApi({ router, history: data.history, now });
  makeDownloadsApi({ router, downloads: data.downloads, confirmKeep: data.confirmKeep, now });
  makeBrowsingDataApi({
    router,
    history: data.history,
    forgetDownloads: data.downloads.forget,
    clearCache: data.clearCache,
    changed: data.changed,
  });

  router.handle("runtime.openOptionsPage", {
    args: Schema.Tuple([]),
    run: async (caller) => {
      const page = optionsPageOf(caller.extension.manifest);
      if (page === null) refuse("Could not create an options page.");
      const url = new URL(page, caller.extension.url).href;
      // Its options already open come in front, as Chrome brings them.
      const open = host.tabs().find((tab) => tab.contents.getURL() === url);
      if (open !== undefined) host.bringToFront(open.contents);
      else await host.openTab({ url, active: true, window: null, index: null });
    },
  });
  // The command that presses its button first, then its own, as Chromium's `CommandsGetAllFunction`.
  router.handle("commands.getAll", {
    args: Schema.Tuple([]),
    run: (caller) =>
      options
        .commandsOf(caller.extension.id)
        .toSorted((a, b) => Number(isActionCommand(b.name)) - Number(isActionCommand(a.name))),
  });

  // The preload, for every frame and service worker of the session: an extension's own gets the
  // APIs, a site's nothing (`extensionApi.preload.ts`).
  const { preload } = options;
  shared.registerPreloadScript({ type: "frame", id: `${PRELOAD_ID}-frame`, filePath: preload });
  shared.registerPreloadScript({
    type: "service-worker",
    id: `${PRELOAD_ID}-worker`,
    filePath: preload,
  });

  for (const extension of shared.extensions.getAllExtensions()) loadedOf(extension);
  shared.extensions.on("extension-loaded", (_event, extension) => {
    loadedOf(extension);
    options.buttonsChanged();
  });
  shared.extensions.on("extension-unloaded", (_event, extension) => {
    const id = decodeId(extension.id);
    if (Option.isNone(id)) return;
    const gone = loaded.get(id.value);
    loaded.delete(id.value);
    router.forget(id.value);
    action.forget(id.value);
    menus.forget(id.value);
    notifications.forget(id.value);
    panels.forget(id.value);
    if (gone !== undefined) permissions.forget(gone);
    options.buttonsChanged();
  });

  const loadedById = (id: BrowserExtensionId) => loaded.get(id);
  return {
    // A press of a button that opens its extension's side panel shows no popup (`pressed`).
    buttons: (tab) =>
      action.buttons(tab).map((button) => {
        const extension = loadedById(button.extension);
        return tab !== null && extension !== undefined && panels.pressToggles(extension, tab)
          ? { ...button, popup: "" }
          : button;
      }),
    pressed: (id, tab) => {
      const extension = loadedById(id);
      if (extension === undefined) return;
      // Its side panel opens or closes, with no `activeTab` grant: the panel outlasts the tab,
      // as Chromium's `ExtensionActionRunner::RunAction` has it.
      const window = tabs.byId(tab)?.window;
      if (panels.pressToggles(extension, tab) && window !== undefined) {
        panels.toggle(extension, window);
        return;
      }
      permissions.invoked(extension, tab);
      action.pressed(extension, tab);
    },
    popupOpened: (id) => {
      const extension = loadedById(id);
      const tab = tabs.activeTab();
      if (extension !== undefined && tab !== undefined)
        permissions.invoked(extension, tab.contents.id);
    },
    menuRows: (contents, params) => menus.rows(contents, params),
    tabOpened: (contents) => {
      navigation.observe(contents);
      // A page that goes to another document keeps no extension's button settings, and one that
      // goes to another site no `activeTab` grant, as Chrome clears them.
      let origin = URL.parse(contents.getURL())?.origin ?? null;
      contents.on("did-navigate", (_event, url) => {
        action.tabLeft(contents.id);
        const next = URL.parse(url)?.origin ?? null;
        if (next !== origin) permissions.tabLeft(contents.id);
        origin = next;
      });
      const id = contents.id;
      contents.once("destroyed", () => {
        permissions.tabLeft(id);
        action.tabLeft(id);
        panels.tabClosed(id);
      });
      tabs.changed();
    },
    changed: () => {
      tabs.changed();
      panels.changed();
    },
    panel: (window) => panels.shown(window),
    panelChoices: (window) => panels.choices(window),
    togglePanel: (id, window) => {
      const extension = loadedById(id);
      if (extension !== undefined) panels.toggle(extension, window);
    },
    choosePanel: (window, id) => panels.choose(window, id),
    listensForCommands: (id) => router.listens(id, "commands.onCommand"),
    commandPressed: (id, command, tab, grants) => {
      const extension = loadedById(id);
      if (extension === undefined) return;
      // It may reach the tab in front as it hears the command (`activeTab`), as Chromium's
      // `ExtensionKeybindingRegistry::CommandExecuted` grants before it tells it, but for a media
      // key; a global one, pressed outside the browser, has no tab.
      const found = tab === null ? undefined : tabs.byId(tab);
      if (found !== undefined && grants) permissions.invoked(extension, found.contents.id);
      router.emit(
        "commands.onCommand",
        (listener) => {
          const details = found === undefined ? null : tabs.details(found.contents, listener);
          return details === null ? [command] : [command, details];
        },
        id,
        true,
      );
    },
  };
};
