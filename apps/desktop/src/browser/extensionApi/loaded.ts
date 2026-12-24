// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ExtensionManifest } from "@j3-bots/browser/extensions";
import type { BrowserExtensionId, BrowserTabRef } from "@j3-bots/contracts";
import type {
  BrowserWindowId,
  DesktopBrowserCommand,
  DesktopTabGroup,
  TabGroupId,
} from "@j3-bots/desktop-bridge";
import type { BrowserWindow, WebContents } from "electron";

// What the runtime's APIs share (decision 0178): an extension as it runs,
// and the browser they act on, which the app gives them in its own terms.

/** An extension loaded in the shared session, as its manifest read. */
export interface Loaded {
  readonly id: BrowserExtensionId;
  /** Its origin, with a slash: `chrome-extension://<id>/`. */
  readonly url: string;
  readonly folder: string;
  readonly name: string;
  readonly manifest: ExtensionManifest;
  /**
   * The APIs it was granted beyond its manifest's own (`permissions.request`).
   * Sites are never granted so: they are its manifest's, as loaded (decision 0180).
   */
  readonly granted: {
    readonly permissions: Set<string>;
  };
}

/** A tab of the person's, of the shared session, as its window's strip holds it. */
export interface HostTab {
  readonly ref: BrowserTabRef;
  /**
   * What the extensions and Electron's own APIs know it by: its page's
   * `WebContents` id, or while it sleeps, one no page has now.
   */
  readonly id: number;
  /** Its page, or what it shows while it sleeps with none: a discarded tab, in Chrome's words. */
  readonly page:
    | { readonly _tag: "awake"; readonly contents: WebContents }
    | {
        readonly _tag: "asleep";
        readonly url: string;
        readonly title: string;
        readonly muted: boolean;
        readonly canGoBack: boolean;
        readonly canGoForward: boolean;
      };
  /** 1 is 100%. */
  readonly zoom: number;
  readonly window: BrowserWindowId;
  readonly pinned: boolean;
  /** Its group's id, as the app knows it. */
  readonly group: TabGroupId | null;
  /** Whether it may sleep by itself: not while an extension asked to keep it awake. */
  readonly autoDiscardable: boolean;
}

/** The address of the page `tab` shows, or opens on once it wakes. */
export const urlOf = ({ page }: HostTab): string =>
  page._tag === "asleep" ? page.url : page.contents.isDestroyed() ? "" : page.contents.getURL();

/** A group of the person's tabs, as its window's strip holds it. */
export interface HostGroup {
  readonly group: DesktopTabGroup;
  readonly window: BrowserWindowId;
}

/** One of the browser's windows, open on the screen or put away. */
interface HostWindow {
  readonly id: BrowserWindowId;
  /** Its window while it is open. */
  readonly window: BrowserWindow | null;
}

/** The browser, as the extensions act on it: the app's own tabs and windows, and its commands. */
export interface ExtensionHost {
  /** The shared tabs, window by window, each window's in its strip's order. */
  readonly tabs: () => ReadonlyArray<HostTab>;
  /** The groups, window by window, each window's in its strip's order. */
  readonly groups: () => ReadonlyArray<HostGroup>;
  /**
   * Puts the tabs `refs` in the group `into`, or in a new group where the
   * first of them is, in their strip's order, those of another window moved
   * to `window` first, as `chrome.tabs.group` does: answers the group, or
   * null when it made none.
   */
  readonly groupTabs: (
    refs: ReadonlyArray<BrowserTabRef>,
    into: TabGroupId | null,
    window: BrowserWindowId,
  ) => TabGroupId | null;
  /** Moves the group `id`, its tabs together, to `index` of `window`'s tabs without its own. */
  readonly moveGroup: (id: TabGroupId, window: BrowserWindowId, index: number) => void;
  /** The tab in front of `window`. */
  readonly front: (window: BrowserWindowId) => BrowserTabRef | null;
  readonly windows: () => ReadonlyArray<HostWindow>;
  /** The window the person used last. */
  readonly lastFocused: () => BrowserWindowId | null;
  /** The window whose view `contents` is, as an extension's popup is one of its window's. */
  readonly windowOfView: (contents: WebContents) => BrowserWindowId | null;
  /** Carries out a command on the browser as the person's would, from `window`'s page. */
  readonly command: (asked: DesktopBrowserCommand, window: BrowserWindowId | null) => void;
  /**
   * Opens a tab of the person's at `url`, or blank, in `window` or the one
   * used last, at `index` there, last of it (`"last"`, as `chrome.tabs.create`
   * puts one), or beside its tab in front (`null`, as a link from it opens),
   * in front when `active`. Fails for an address a tab may not show.
   */
  readonly openTab: (asked: {
    readonly url: string | null;
    readonly active: boolean;
    readonly window: BrowserWindowId | null;
    readonly index: number | "last" | null;
  }) => Promise<WebContents>;
  /** Opens a window on new tabs at `urls`, or one blank: answers the window. */
  readonly openWindow: (asked: {
    readonly urls: ReadonlyArray<string>;
    readonly focused: boolean;
  }) => Promise<BrowserWindowId>;
  /**
   * Brings the tab in front of its window, unless a bot is driving it:
   * answers whether it is in front.
   */
  readonly bringToFront: (tab: BrowserTabRef) => boolean;
  readonly closeTab: (tab: BrowserTabRef) => void;
  /** Says whether the tab may sleep by itself, for as long as it is open. */
  readonly setAutoDiscardable: (tab: BrowserTabRef, may: boolean) => void;
  /** The tab's page, opened again first if the tab sleeps. */
  readonly wake: (tab: BrowserTabRef) => Promise<WebContents>;
  /** Takes the tab's page to `url`, an address it may show, as the person's address bar would. */
  readonly navigate: (tab: HostTab, url: string) => void;
  /** Whether an extension may take a page to `url`: where a tab's page may go. */
  readonly mayGo: (url: string) => boolean;
}
