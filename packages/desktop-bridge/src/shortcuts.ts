// SPDX-License-Identifier: AGPL-3.0-or-later

// The browser's shortcuts, as plain functions of the key pressed: the
// desktop app's main process reads them from a tab's keys, its window's page
// from its own, and a tab's preload from the page's (`pageKeys.preload.ts`),
// which loads no more than this for each page.

/** The browser's shortcuts, by what each does. */
export const BROWSER_SHORTCUTS = [
  "newTab",
  "newPrivateWindow",
  "newWindow",
  "closeWindow",
  "closeTab",
  "reopenTab",
  "nextTab",
  "previousTab",
  "tab1",
  "tab2",
  "tab3",
  "tab4",
  "tab5",
  "tab6",
  "tab7",
  "tab8",
  "lastTab",
  "address",
  "back",
  "forward",
  "home",
  "reload",
  "reloadSkippingCache",
  "stop",
  "find",
  "findNext",
  "findPrevious",
  "zoomIn",
  "zoomOut",
  "zoomReset",
  "downloads",
  "history",
  "clearData",
  "print",
  "systemPrint",
  "savePage",
  "viewSource",
  "botConversation",
  "bookmark",
  "bookmarkAllTabs",
  "bookmarksBar",
  "bookmarks",
  "moveTabEarlier",
  "moveTabLater",
  "searchTabs",
  "fullscreen",
  "devTools",
  "screenshot",
  "taskManager",
  "nextPane",
  "previousPane",
  "focusToolbar",
  "focusBookmarksBar",
  "caretBrowsing",
] as const;
export type BrowserShortcut = (typeof BROWSER_SHORTCUTS)[number];

/**
 * Whether a shortcut opens a part of the browser's own controls that takes
 * the keys as it opens: the address, the find box, Clear browsing data, the
 * star's editor, the dialog that bookmarks every tab, the search of the tabs,
 * the print preview, a new tab's address, the toolbar, the bookmarks bar, and
 * caret browsing's question. Pressed while a page has the keys, the window's
 * page takes them for it, or that part's keys (Escape, the arrows, typing)
 * stay with the page. The history, downloads and bookmarks pages take no
 * focus as they open, so the keys there would go to whatever of the window
 * had them last, as the composer.
 */
const TAKES_THE_KEYS: Readonly<Record<BrowserShortcut, boolean>> = {
  newTab: true,
  newPrivateWindow: false,
  newWindow: false,
  closeWindow: false,
  closeTab: false,
  reopenTab: false,
  nextTab: false,
  previousTab: false,
  tab1: false,
  tab2: false,
  tab3: false,
  tab4: false,
  tab5: false,
  tab6: false,
  tab7: false,
  tab8: false,
  lastTab: false,
  address: true,
  back: false,
  forward: false,
  home: false,
  reload: false,
  reloadSkippingCache: false,
  stop: false,
  find: true,
  findNext: false,
  findPrevious: false,
  zoomIn: false,
  zoomOut: false,
  zoomReset: false,
  downloads: false,
  history: false,
  clearData: true,
  print: true,
  systemPrint: false,
  savePage: false,
  viewSource: false,
  botConversation: false,
  bookmark: true,
  bookmarkAllTabs: true,
  bookmarksBar: false,
  bookmarks: false,
  moveTabEarlier: false,
  moveTabLater: false,
  searchTabs: true,
  fullscreen: false,
  devTools: false,
  screenshot: true,
  taskManager: true,
  nextPane: true,
  previousPane: true,
  focusToolbar: true,
  focusBookmarksBar: true,
  caretBrowsing: true,
};

/** Whether `shortcut` opens browser controls that need the window's page to have the keys. */
export const shortcutTakesTheKeys = (shortcut: BrowserShortcut): boolean =>
  TAKES_THE_KEYS[shortcut];

/**
 * The shortcuts a page never hears first, Chrome's reserved commands (Read in
 * Chromium's `accelerator_table.cc`, `kReservedCommandIds`, at 1e4f04e4):
 * opening and closing tabs and windows, reopening a closed tab, and moving to
 * the next or previous tab. Any other the page has the keys for goes to it
 * first, and the browser acts only if the page leaves it, as Chrome does.
 */
const RESERVED: Readonly<Record<BrowserShortcut, boolean>> = {
  newTab: true,
  newPrivateWindow: true,
  newWindow: true,
  closeWindow: true,
  closeTab: true,
  reopenTab: true,
  nextTab: true,
  previousTab: true,
  tab1: false,
  tab2: false,
  tab3: false,
  tab4: false,
  tab5: false,
  tab6: false,
  tab7: false,
  tab8: false,
  lastTab: false,
  address: false,
  back: false,
  forward: false,
  home: false,
  reload: false,
  reloadSkippingCache: false,
  stop: false,
  find: false,
  findNext: false,
  findPrevious: false,
  zoomIn: false,
  zoomOut: false,
  zoomReset: false,
  downloads: false,
  history: false,
  clearData: false,
  print: false,
  systemPrint: false,
  savePage: false,
  viewSource: false,
  botConversation: false,
  bookmark: false,
  bookmarkAllTabs: false,
  bookmarksBar: false,
  bookmarks: false,
  moveTabEarlier: false,
  moveTabLater: false,
  searchTabs: false,
  fullscreen: false,
  devTools: false,
  screenshot: false,
  taskManager: false,
  nextPane: false,
  previousPane: false,
  focusToolbar: false,
  focusBookmarksBar: false,
  caretBrowsing: false,
};

/**
 * Whether the browser takes `shortcut` before the page hears it, as Chrome
 * does (Read, `IsReservedCommandOrKey` in `browser_command_controller.cc`, at
 * 1e4f04e4). While the window fills the screen, the page hears every
 * shortcut first but the one that leaves it. On a Mac only while the
 * toolbar is hidden, as under a page that fills the window: while it shows,
 * the browser keeps its own and the one that leaves full screen.
 */
export const shortcutIsReserved = (
  shortcut: BrowserShortcut,
  options: {
    readonly mac: boolean;
    readonly fullscreen: boolean;
    readonly toolbarShowing: boolean;
  },
): boolean => {
  if (shortcut === "fullscreen" && options.fullscreen) return true;
  if (options.fullscreen && !(options.mac && options.toolbarShowing)) return false;
  return RESERVED[shortcut];
};

/** A key pressed, as both a page's keyboard event and Electron's input give it. */
export interface PressedKey {
  /** The key's value (`KeyboardEvent.key`). */
  readonly key: string;
  /**
   * Where the key is on the keyboard (`KeyboardEvent.code`), for a Mac's
   * ⌥ shortcuts: Option makes the key's value another character.
   */
  readonly code: string;
  readonly ctrl: boolean;
  readonly meta: boolean;
  readonly shift: boolean;
  readonly alt: boolean;
}

const TAB_KEYS: ReadonlyArray<BrowserShortcut> = [
  "tab1",
  "tab2",
  "tab3",
  "tab4",
  "tab5",
  "tab6",
  "tab7",
  "tab8",
  "lastTab",
];

/**
 * The browser shortcut `pressed` is, if any: the ones every browser has,
 * with ⌘ in place of Ctrl on a Mac. Escape stops a page only while it loads;
 * otherwise it is the page's.
 */
export const browserShortcutOf = (
  pressed: PressedKey,
  options: { readonly mac: boolean; readonly loading: boolean },
): BrowserShortcut | null => {
  const { ctrl, meta, shift, alt } = pressed;
  const key = pressed.key.length === 1 ? pressed.key.toLowerCase() : pressed.key;
  const command = options.mac ? meta && !ctrl : ctrl && !meta;
  // A Mac's window fills the screen with ⌃⌘F, and opens the developer tools with ⌥⌘I.
  if (options.mac && ctrl && meta && !shift && !alt && key === "f") return "fullscreen";
  if (options.mac && meta && alt && !ctrl && !shift && pressed.code === "KeyI") return "devTools";
  if (key === "Tab" && ctrl && !alt) return shift ? "previousTab" : "nextTab";
  // Ctrl+PgDn and Ctrl+PgUp, on a Mac too.
  if (ctrl && !meta && !alt && !shift && (key === "PageDown" || key === "PageUp")) {
    return key === "PageDown" ? "nextTab" : "previousTab";
  }
  if (!command) {
    // The toolbar and the bookmarks bar take the keys with Alt+Shift+T and Alt+Shift+B.
    if (alt && shift && !ctrl && !meta && !options.mac) {
      if (key === "t") return "focusToolbar";
      if (key === "b") return "focusBookmarksBar";
    }
    if (alt && !ctrl && !meta && !shift && !options.mac) {
      if (key === "ArrowLeft") return "back";
      if (key === "ArrowRight") return "forward";
      if (key === "Home") return "home";
      if (key === "d") return "address";
    }
    if (!ctrl && !meta && !alt && !shift) {
      if (key === "F5") return "reload";
      if (key === "F12") return "devTools";
      if (key === "F3" && !options.mac) return "findNext";
      if (key === "F7") return "caretBrowsing";
      if (key === "F6" && !options.mac) return "nextPane";
      if (key === "F11" && !options.mac) return "fullscreen";
      if (key === "Escape" && options.loading) return "stop";
    }
    // Not on a Mac, where Chrome has none of the F5 keys (Read in
    // `accelerator_table.cc`, at 1e4f04e4), and VoiceOver is ⌘F5.
    if (shift && !ctrl && !meta && !alt && !options.mac) {
      if (key === "F5") return "reloadSkippingCache";
      if (key === "F3") return "findPrevious";
    }
    // Chrome's task manager (Read in `accelerator_table.cc`, at 1e4f04e4), which a Mac's
    // Chrome reaches from its menus alone.
    if (shift && !ctrl && !meta && !alt && key === "Escape" && !options.mac) return "taskManager";
    if (shift && !ctrl && !meta && !alt && key === "F6" && !options.mac) return "previousPane";
    return null;
  }
  // A Mac shows a page's source with ⌥⌘U, prints through the system's dialog with ⌥⌘P,
  // and moves between tabs with ⌥⌘→ and ⌥⌘←.
  if (options.mac && alt && !shift && pressed.code === "KeyU") return "viewSource";
  if (options.mac && alt && !shift && pressed.code === "KeyP") return "systemPrint";
  if (options.mac && alt && !shift && (key === "ArrowRight" || key === "ArrowLeft")) {
    return key === "ArrowRight" ? "nextTab" : "previousTab";
  }
  // And between the address, the bookmarks bar and the page with ⌥⌘↓ and ⌥⌘↑, as F6 elsewhere.
  if (options.mac && alt && !shift && (key === "ArrowDown" || key === "ArrowUp")) {
    return key === "ArrowDown" ? "nextPane" : "previousPane";
  }
  if (alt) return null;
  // Chrome's Clear browsing data: Ctrl+Shift+Delete, and ⇧⌘⌫ on a Mac, whose Delete is Backspace.
  if (shift && key === (options.mac ? "Backspace" : "Delete")) return "clearData";
  if (shift) {
    // And with ⇧⌘] and ⇧⌘[, read by the key's place: Shift makes them braces.
    if (options.mac && pressed.code === "BracketRight") return "nextTab";
    if (options.mac && pressed.code === "BracketLeft") return "previousTab";
    switch (key) {
      case "r":
        return "reloadSkippingCache";
      case "n":
        return "newPrivateWindow";
      case "w":
        return "closeWindow";
      case "t":
        return "reopenTab";
      case "k":
        return "botConversation";
      case "b":
        return "bookmarksBar";
      case "d":
        return "bookmarkAllTabs";
      case "o":
        return "bookmarks";
      case "a":
        return "searchTabs";
      case "h":
        // A Mac's way home: elsewhere, Alt+Home.
        return options.mac ? "home" : null;
      case "i":
        return options.mac ? null : "devTools";
      case "p":
        return options.mac ? null : "systemPrint";
      case "s":
        return "screenshot";
      case "g":
        return "findPrevious";
      case "PageUp":
        return "moveTabEarlier";
      case "PageDown":
        return "moveTabLater";
      case "+":
        return "zoomIn";
      default:
        return null;
    }
  }
  const digit = /^[1-9]$/.test(key) ? Number(key) : null;
  if (digit !== null) return TAB_KEYS[digit - 1] ?? null;
  switch (key) {
    case "t":
      return "newTab";
    case "n":
      return "newWindow";
    case "w":
      return "closeTab";
    case "l":
      return "address";
    case "r":
      return "reload";
    case "F5":
      return options.mac ? null : "reloadSkippingCache";
    case "F4":
      return options.mac ? null : "closeTab";
    case "f":
      return "find";
    case "g":
      return "findNext";
    case "=":
    case "+":
      return "zoomIn";
    case "-":
      return "zoomOut";
    case "0":
      return "zoomReset";
    case "j":
      return "downloads";
    case "d":
      return "bookmark";
    case "h":
      // ⌘H hides the app on a Mac; its history is ⌘Y.
      return options.mac ? null : "history";
    case "y":
      return options.mac ? "history" : null;
    case "p":
      return "print";
    case "s":
      return "savePage";
    case "u":
      return options.mac ? null : "viewSource";
    case "[":
      return options.mac ? "back" : null;
    case "]":
      return options.mac ? "forward" : null;
    default:
      return null;
  }
};
