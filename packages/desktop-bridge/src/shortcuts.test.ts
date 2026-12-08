// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { browserShortcutOf, shortcutIsReserved, type PressedKey } from "./shortcuts.ts";

const press = (key: string, held: Partial<Omit<PressedKey, "key">> = {}): PressedKey => ({
  key,
  code: "",
  ctrl: false,
  meta: false,
  shift: false,
  alt: false,
  ...held,
});
const pc = { mac: false, loading: false };
const mac = { mac: true, loading: false };

describe("the browser's shortcuts", () => {
  it("reads Ctrl on Windows and Linux, and ⌘ on a Mac", () => {
    assert.strictEqual(browserShortcutOf(press("t", { ctrl: true }), pc), "newTab");
    assert.strictEqual(browserShortcutOf(press("t", { meta: true }), mac), "newTab");
    assert.isNull(browserShortcutOf(press("t", { ctrl: true }), mac));
    assert.isNull(browserShortcutOf(press("t", { meta: true }), pc));
    assert.strictEqual(
      browserShortcutOf(press("N", { ctrl: true, shift: true }), pc),
      "newPrivateWindow",
    );
    assert.strictEqual(browserShortcutOf(press("T", { ctrl: true, shift: true }), pc), "reopenTab");
  });

  it("opens a window with N and closes it with Shift and W, as Chrome does", () => {
    assert.strictEqual(browserShortcutOf(press("n", { ctrl: true }), pc), "newWindow");
    assert.strictEqual(browserShortcutOf(press("n", { meta: true }), mac), "newWindow");
    assert.strictEqual(browserShortcutOf(press("w", { ctrl: true }), pc), "closeTab");
    assert.strictEqual(
      browserShortcutOf(press("W", { meta: true, shift: true }), mac),
      "closeWindow",
    );
  });

  it("goes to a tab by its number, and to the last with 9", () => {
    assert.strictEqual(browserShortcutOf(press("3", { ctrl: true }), pc), "tab3");
    assert.strictEqual(browserShortcutOf(press("9", { ctrl: true }), pc), "lastTab");
    assert.strictEqual(browserShortcutOf(press("Tab", { ctrl: true }), mac), "nextTab");
    assert.strictEqual(
      browserShortcutOf(press("Tab", { ctrl: true, shift: true }), pc),
      "previousTab",
    );
  });

  it("finds the next and previous match with F3 and G, as Chrome does", () => {
    assert.strictEqual(browserShortcutOf(press("F3"), pc), "findNext");
    assert.strictEqual(browserShortcutOf(press("F3", { shift: true }), pc), "findPrevious");
    assert.strictEqual(browserShortcutOf(press("g", { ctrl: true }), pc), "findNext");
    assert.strictEqual(
      browserShortcutOf(press("G", { ctrl: true, shift: true }), pc),
      "findPrevious",
    );
    assert.strictEqual(browserShortcutOf(press("g", { meta: true }), mac), "findNext");
    assert.strictEqual(
      browserShortcutOf(press("G", { meta: true, shift: true }), mac),
      "findPrevious",
    );
    assert.isNull(browserShortcutOf(press("F3"), mac));
  });

  it("bookmarks with Ctrl+D, every tab with Shift, and shows the bookmarks bar with Shift+B", () => {
    assert.strictEqual(browserShortcutOf(press("d", { ctrl: true }), pc), "bookmark");
    assert.strictEqual(
      browserShortcutOf(press("D", { meta: true, shift: true }), mac),
      "bookmarkAllTabs",
    );
    assert.strictEqual(
      browserShortcutOf(press("B", { meta: true, shift: true }), mac),
      "bookmarksBar",
    );
  });

  it("moves the tab in front with Shift and the page keys, and searches the tabs with A", () => {
    const shift = { ctrl: true, shift: true };
    assert.strictEqual(browserShortcutOf(press("PageUp", shift), pc), "moveTabEarlier");
    assert.strictEqual(browserShortcutOf(press("PageDown", shift), pc), "moveTabLater");
    assert.strictEqual(browserShortcutOf(press("A", shift), pc), "searchTabs");
    assert.isNull(browserShortcutOf(press("a", { ctrl: true }), pc));
  });

  it("leaves Escape to the page unless the page is loading", () => {
    assert.isNull(browserShortcutOf(press("Escape"), pc));
    assert.strictEqual(browserShortcutOf(press("Escape"), { mac: false, loading: true }), "stop");
  });

  it("previews printing with Ctrl+P, and prints through the system's dialog with Shift, ⌥⌘P on a Mac", () => {
    assert.strictEqual(browserShortcutOf(press("p", { ctrl: true }), pc), "print");
    assert.strictEqual(browserShortcutOf(press("p", { meta: true }), mac), "print");
    assert.strictEqual(
      browserShortcutOf(press("P", { ctrl: true, shift: true }), pc),
      "systemPrint",
    );
    assert.isNull(browserShortcutOf(press("P", { meta: true, shift: true }), mac));
    // Option makes P another character on a Mac: the key's place is what tells it.
    assert.strictEqual(
      browserShortcutOf(press("π", { meta: true, alt: true, code: "KeyP" }), mac),
      "systemPrint",
    );
  });

  it("saves the page with Ctrl+S, and shows its source with Ctrl+U, ⌥⌘U on a Mac", () => {
    assert.strictEqual(browserShortcutOf(press("s", { ctrl: true }), pc), "savePage");
    assert.strictEqual(browserShortcutOf(press("s", { meta: true }), mac), "savePage");
    assert.strictEqual(browserShortcutOf(press("u", { ctrl: true }), pc), "viewSource");
    assert.isNull(browserShortcutOf(press("u", { meta: true }), mac));
    // Option makes U a dead key on a Mac: the key's place is what tells it.
    assert.strictEqual(
      browserShortcutOf(press("Dead", { meta: true, alt: true, code: "KeyU" }), mac),
      "viewSource",
    );
    assert.isNull(browserShortcutOf(press("u", { ctrl: true, alt: true, code: "KeyU" }), pc));
  });

  it("clears browsing data with Shift and Delete, which is Backspace on a Mac", () => {
    assert.strictEqual(
      browserShortcutOf(press("Delete", { ctrl: true, shift: true }), pc),
      "clearData",
    );
    assert.strictEqual(
      browserShortcutOf(press("Backspace", { meta: true, shift: true }), mac),
      "clearData",
    );
    assert.isNull(browserShortcutOf(press("Backspace", { ctrl: true, shift: true }), pc));
    assert.isNull(browserShortcutOf(press("Delete", { ctrl: true }), pc));
  });

  it("keeps the system's own keys: ⌘H hides the app on a Mac", () => {
    assert.isNull(browserShortcutOf(press("h", { meta: true }), mac));
    assert.strictEqual(browserShortcutOf(press("y", { meta: true }), mac), "history");
    assert.strictEqual(browserShortcutOf(press("ArrowLeft", { alt: true }), pc), "back");
    assert.isNull(browserShortcutOf(press("ArrowLeft", { alt: true }), mac));
    assert.isNull(browserShortcutOf(press("a"), pc));
  });

  it("fills the screen with F11, and with ⌃⌘F on a Mac, where F11 is the system's", () => {
    assert.strictEqual(browserShortcutOf(press("F11"), pc), "fullscreen");
    assert.isNull(browserShortcutOf(press("F11"), mac));
    assert.strictEqual(
      browserShortcutOf(press("f", { ctrl: true, meta: true }), mac),
      "fullscreen",
    );
    assert.strictEqual(browserShortcutOf(press("f", { meta: true }), mac), "find");
  });

  it("opens the developer tools with F12 and Ctrl+Shift+I, and with ⌥⌘I on a Mac", () => {
    assert.strictEqual(browserShortcutOf(press("F12"), pc), "devTools");
    assert.strictEqual(browserShortcutOf(press("F12"), mac), "devTools");
    assert.strictEqual(browserShortcutOf(press("I", { ctrl: true, shift: true }), pc), "devTools");
    assert.isNull(browserShortcutOf(press("I", { meta: true, shift: true }), mac));
    // Option makes I another character on a Mac: the key's place is what tells it.
    assert.strictEqual(
      browserShortcutOf(press("ˆ", { meta: true, alt: true, code: "KeyI" }), mac),
      "devTools",
    );
    assert.isNull(browserShortcutOf(press("i", { ctrl: true, alt: true, code: "KeyI" }), pc));
  });

  it("opens the task manager with Shift+Esc, which a Mac leaves to the page", () => {
    assert.strictEqual(browserShortcutOf(press("Escape", { shift: true }), pc), "taskManager");
    assert.strictEqual(
      browserShortcutOf(press("Escape", { shift: true }), { ...pc, loading: true }),
      "taskManager",
    );
    assert.isNull(browserShortcutOf(press("Escape", { shift: true }), mac));
  });

  it("takes a screenshot with Ctrl+Shift+S, and ⌘⇧S on a Mac", () => {
    assert.strictEqual(
      browserShortcutOf(press("S", { ctrl: true, shift: true }), pc),
      "screenshot",
    );
    assert.strictEqual(
      browserShortcutOf(press("S", { meta: true, shift: true }), mac),
      "screenshot",
    );
  });

  it("lets a page take a shortcut first, as Chrome does, but for opening, closing and moving between tabs", () => {
    const windowed = { mac: false, fullscreen: false, toolbarShowing: true };
    assert.isFalse(shortcutIsReserved("savePage", windowed));
    assert.isFalse(shortcutIsReserved("find", windowed));
    assert.isFalse(shortcutIsReserved("fullscreen", windowed));
    assert.isTrue(shortcutIsReserved("newTab", windowed));
    assert.isTrue(shortcutIsReserved("closeTab", windowed));
    assert.isTrue(shortcutIsReserved("nextTab", windowed));
    // Filling the screen, a page hears every one first but the key that leaves it.
    const full = { mac: false, fullscreen: true, toolbarShowing: true };
    assert.isFalse(shortcutIsReserved("closeTab", full));
    assert.isTrue(shortcutIsReserved("fullscreen", full));
  });

  it("keeps its own on a Mac in full screen while the toolbar shows", () => {
    const toolbar = { mac: true, fullscreen: true, toolbarShowing: true };
    assert.isTrue(shortcutIsReserved("closeTab", toolbar));
    assert.isTrue(shortcutIsReserved("fullscreen", toolbar));
    assert.isFalse(shortcutIsReserved("find", toolbar));
    // Under a page that fills the window, as a video in full screen does.
    const page = { mac: true, fullscreen: true, toolbarShowing: false };
    assert.isFalse(shortcutIsReserved("closeTab", page));
    assert.isTrue(shortcutIsReserved("fullscreen", page));
  });

  it("moves between tabs with Ctrl+PgDn and Ctrl+PgUp, and on a Mac with ⌥⌘→ and ⇧⌘]", () => {
    assert.strictEqual(browserShortcutOf(press("PageDown", { ctrl: true }), pc), "nextTab");
    assert.strictEqual(browserShortcutOf(press("PageUp", { ctrl: true }), mac), "previousTab");
    assert.strictEqual(
      browserShortcutOf(press("ArrowRight", { meta: true, alt: true }), mac),
      "nextTab",
    );
    assert.strictEqual(
      browserShortcutOf(press("{", { code: "BracketLeft", meta: true, shift: true }), mac),
      "previousTab",
    );
    // Ctrl+Shift+PgDn still moves the tab itself.
    assert.strictEqual(
      browserShortcutOf(press("PageDown", { ctrl: true, shift: true }), pc),
      "moveTabLater",
    );
  });

  it("goes home with Alt+Home, and with ⇧⌘H on a Mac", () => {
    assert.strictEqual(browserShortcutOf(press("Home", { alt: true }), pc), "home");
    assert.strictEqual(browserShortcutOf(press("H", { meta: true, shift: true }), mac), "home");
    assert.isNull(browserShortcutOf(press("H", { ctrl: true, shift: true }), pc));
  });

  it("goes to the address with Alt+D as well as Ctrl+L", () => {
    assert.strictEqual(browserShortcutOf(press("d", { alt: true }), pc), "address");
    assert.isNull(browserShortcutOf(press("d", { alt: true }), mac));
  });

  it("moves between the address, the bookmarks bar and the page with F6, ⌥⌘↓ on a Mac", () => {
    assert.strictEqual(browserShortcutOf(press("F6"), pc), "nextPane");
    assert.strictEqual(browserShortcutOf(press("F6", { shift: true }), pc), "previousPane");
    assert.strictEqual(
      browserShortcutOf(press("ArrowDown", { meta: true, alt: true }), mac),
      "nextPane",
    );
    assert.strictEqual(
      browserShortcutOf(press("ArrowUp", { meta: true, alt: true }), mac),
      "previousPane",
    );
    assert.isNull(browserShortcutOf(press("F6"), mac));
  });

  it("takes the keys to the toolbar and the bookmarks bar with Alt+Shift+T and Alt+Shift+B", () => {
    const altShift = { alt: true, shift: true };
    assert.strictEqual(browserShortcutOf(press("T", altShift), pc), "focusToolbar");
    assert.strictEqual(browserShortcutOf(press("B", altShift), pc), "focusBookmarksBar");
    assert.isNull(browserShortcutOf(press("T", { ...altShift, ctrl: true }), pc));
  });

  it("closes the tab with Ctrl+F4 and turns caret browsing on or off with F7", () => {
    assert.strictEqual(browserShortcutOf(press("F4", { ctrl: true }), pc), "closeTab");
    assert.isNull(browserShortcutOf(press("F4", { meta: true }), mac));
    assert.strictEqual(browserShortcutOf(press("F7"), pc), "caretBrowsing");
    assert.strictEqual(browserShortcutOf(press("F7"), mac), "caretBrowsing");
  });

  it("reloads from the network with Ctrl+Shift+R, Shift+F5 and Ctrl+F5", () => {
    assert.strictEqual(
      browserShortcutOf(press("R", { ctrl: true, shift: true }), pc),
      "reloadSkippingCache",
    );
    assert.strictEqual(
      browserShortcutOf(press("r", { meta: true, shift: true }), mac),
      "reloadSkippingCache",
    );
    assert.strictEqual(browserShortcutOf(press("F5", { shift: true }), pc), "reloadSkippingCache");
    assert.strictEqual(browserShortcutOf(press("F5", { ctrl: true }), pc), "reloadSkippingCache");
    assert.strictEqual(browserShortcutOf(press("F5"), pc), "reload");
    // A Mac's Chrome has neither, and ⌘F5 is VoiceOver's.
    assert.isNull(browserShortcutOf(press("F5", { meta: true }), mac));
    assert.isNull(browserShortcutOf(press("F5", { shift: true }), mac));
  });

  it("leaves typed text to the page: AltGr on Windows, and ⌥ on a Mac", () => {
    // AltGr+E is Ctrl+Alt+E on Windows, and types €.
    assert.isNull(browserShortcutOf(press("€", { code: "KeyE", ctrl: true, alt: true }), pc));
    assert.isNull(browserShortcutOf(press("@", { code: "KeyQ", ctrl: true, alt: true }), pc));
    assert.isNull(browserShortcutOf(press("ł", { code: "KeyL", ctrl: true, alt: true }), pc));
    assert.isNull(browserShortcutOf(press("ø", { code: "KeyO", alt: true }), mac));
    assert.isNull(browserShortcutOf(press("∂", { code: "KeyD", alt: true }), mac));
  });
});
