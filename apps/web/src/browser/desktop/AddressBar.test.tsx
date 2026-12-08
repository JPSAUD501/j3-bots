// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment happy-dom
import { type Bookmark, BookmarkId, type BookmarkLibrary, BOOKMARKS_BAR } from "@j3-bots/contracts";
import type {
  BrowserAddressBar,
  BrowserClipboard,
  BrowserSuggestion,
  BrowserSuggestRequest,
  DesktopBrowserCommand,
  DesktopBrowserTab,
} from "@j3-bots/desktop-bridge";
import * as DateTime from "effect/DateTime";
import { act, createRef } from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { createTestRoot } from "../../app/testRoot";
import {
  sampleBrowserState,
  sampleDesktopBrowser,
  sampleDesktopTab,
} from "../../gallery/sampleDesktopBrowser";
import { AddressBar } from "./AddressBar";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const TAB = sampleDesktopTab("front");
const STATE = sampleBrowserState([TAB], TAB.ref);

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createTestRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

/**
 * The address bar on the sample tab, whose suggestions `answer` gives for
 * each text typed, and for the ask that waits for the engine's searches:
 * an answer left pending is one still on its way; `clipboard` is what the
 * app says the clipboard holds. What it asked for at once (`asked`), what it
 * asked once the typing paused (`searched`), and the commands it sent are kept.
 */
function mount(
  answer: (text: string, searches: boolean) => Promise<ReadonlyArray<BrowserSuggestion>>,
  {
    tab = TAB,
    bookmarks = null,
    addressBar = STATE.addressBar,
    clipboard = "address",
  }: {
    tab?: DesktopBrowserTab;
    bookmarks?: BookmarkLibrary | null;
    addressBar?: BrowserAddressBar;
    clipboard?: BrowserClipboard;
  } = {},
) {
  const asked: Array<BrowserSuggestRequest> = [];
  const searched: Array<BrowserSuggestRequest> = [];
  const commands: Array<DesktopBrowserCommand> = [];
  const bridge = {
    ...sampleDesktopBrowser(STATE),
    suggest: (request: BrowserSuggestRequest) => {
      (request.searches ? searched : asked).push(request);
      return answer(request.text, request.searches);
    },
    clipboard: () => Promise.resolve(clipboard),
  };
  const addressRef = createRef<HTMLInputElement>();
  act(() =>
    root.render(
      <AddressBar
        bridge={bridge}
        tab={tab}
        coming={null}
        bookmarks={bookmarks}
        command={(command) => commands.push(command)}
        addressBar={addressBar}
        addressRef={addressRef}
        mac={false}
        onCover={() => {}}
      />,
    ),
  );
  const input = container.querySelector("input");
  if (input === null) throw new Error("The address bar has no field.");
  return { asked, searched, commands, input };
}

/**
 * Leaves `text` in `input` as the person would, the field's whole value:
 * by typing, or, with `inputType` a deletion's, by deleting.
 */
const typeIn = async (input: HTMLInputElement, text: string, inputType = "insertText") => {
  await act(async () => {
    input.focus();
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(input, text);
    input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType }));
  });
};

const press = (
  input: HTMLInputElement,
  key: string,
  held: { readonly altKey?: boolean; readonly ctrlKey?: boolean; readonly shiftKey?: boolean } = {},
) =>
  act(() => {
    input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, ...held }));
  });

const pressEnter = (
  input: HTMLInputElement,
  held: { readonly altKey?: boolean; readonly ctrlKey?: boolean } = {},
) => press(input, "Enter", held);

/** Opens the field's own menu, as a right-click on it does, once the app said what the clipboard holds. */
const rightClick = async (input: HTMLInputElement) => {
  await act(async () => {
    input.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 20 }),
    );
  });
};

/** The row of the field's menu named `label`. */
const row = (label: string) => {
  const found = [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find(
    (each) => each.textContent === label,
  );
  if (found === undefined) throw new Error(`The menu has no row "${label}".`);
  return found;
};

/** Waits past the pause in the typing after which the engine is asked. */
const pause = () => act(() => new Promise((resolve) => setTimeout(resolve, 150)));

const bookmark = (id: string, title: string, url: string): Bookmark => ({
  _tag: "link",
  id: BookmarkId.make(id),
  parent: BOOKMARKS_BAR,
  addedBy: { _tag: "person" },
  addedAt: DateTime.makeUnsafe("2026-03-02T09:00:00Z"),
  title,
  url,
});

const LIBRARY: BookmarkLibrary = {
  bookmarks: [
    bookmark("b1", "Bolo da vó", "https://receitas.example/bolo"),
    bookmark("b2", "Bolo de cenoura", "https://receitas.example/cenoura"),
  ],
};

const SHOP_CART: BrowserSuggestion = {
  _tag: "visited",
  url: "https://shop.example/cart",
  title: "Cart",
  icon: null,
  by: { _tag: "person" },
  at: 1,
};

describe("the address bar", () => {
  it("goes to the first suggestion for what is typed now", async () => {
    const { commands, input } = mount((text) =>
      Promise.resolve(
        text === "shop"
          ? [
              {
                _tag: "visited",
                url: "https://shop.example/",
                title: "Shop",
                icon: null,
                by: { _tag: "person" },
                at: 1,
              },
              {
                _tag: "search",
                text: "shop",
                engine: STATE.addressBar.engine,
                url: "https://www.google.com/search?q=shop",
              },
            ]
          : [],
      ),
    );
    await typeIn(input, "shop");
    pressEnter(input);
    expect(commands).toEqual([{ _tag: "go", tab: TAB.ref, input: "https://shop.example/" }]);
  });

  it("goes to what is typed while the suggestions for it are on their way", async () => {
    const { commands, input } = mount((text) =>
      text === "shop"
        ? Promise.resolve([
            {
              _tag: "visited",
              url: "https://shop.example/",
              title: "Shop",
              icon: null,
              by: { _tag: "person" },
              at: 1,
            },
          ])
        : new Promise(() => {}),
    );
    await typeIn(input, "shop");
    // The list for "shop" is still shown; it is not for "shopx".
    await typeIn(input, "shopx");
    pressEnter(input);
    expect(commands).toEqual([{ _tag: "go", tab: TAB.ref, input: "shopx" }]);
  });

  it("asks for no completion once the person deleted some of what they typed", async () => {
    const { asked, input } = mount(() => Promise.resolve([]));
    // Typing over the whole address, selected as the field took focus, is no deletion.
    await typeIn(input, "s");
    await typeIn(input, "shop.example/b");
    await typeIn(input, "shop.example/", "deleteContentBackward");
    await typeIn(input, "shop.example/c");
    // A deletion inside the text counts as well.
    await typeIn(input, "shp.example/c", "deleteContentBackward");
    expect(asked.map(({ text, complete }) => ({ text, complete }))).toEqual([
      { text: "s", complete: true },
      { text: "shop.example/b", complete: true },
      { text: "shop.example/", complete: false },
      { text: "shop.example/c", complete: true },
      { text: "shp.example/c", complete: false },
    ]);
  });

  it("names the tab typed on, which no row offers to go to", async () => {
    const { asked, input } = mount(() => Promise.resolve([]));
    await typeIn(input, "s");
    expect(asked).toEqual([
      { text: "s", complete: true, on: TAB.ref, keyword: null, bookmarks: [], searches: false },
    ]);
  });

  it("shows the completion after what is typed, selected, and goes where it shows", async () => {
    const { commands, input } = mount((text) =>
      Promise.resolve(text.startsWith("shop") ? [SHOP_CART] : []),
    );
    await typeIn(input, "shop");
    expect(input.value).toBe("shop.example/cart");
    expect([input.selectionStart, input.selectionEnd]).toEqual([4, 17]);
    pressEnter(input);
    expect(commands).toEqual([{ _tag: "go", tab: TAB.ref, input: "https://shop.example/cart" }]);
  });

  it("keeps the completion while typing what it shows, before the new list arrives", async () => {
    const { commands, input } = mount((text) =>
      text === "shop" ? Promise.resolve([SHOP_CART]) : new Promise(() => {}),
    );
    await typeIn(input, "shop");
    await typeIn(input, "shop.ex");
    expect(input.value).toBe("shop.example/cart");
    expect([input.selectionStart, input.selectionEnd]).toEqual([7, 17]);
    // Enter goes to the page the completion stands for, not to the text as an address.
    pressEnter(input);
    expect(commands).toEqual([{ _tag: "go", tab: TAB.ref, input: "https://shop.example/cart" }]);
  });

  it("takes the completion away first on Backspace, and brings it back only on typing", async () => {
    const { asked, input } = mount((text) =>
      Promise.resolve(text.startsWith("shop") ? [SHOP_CART] : []),
    );
    await typeIn(input, "shop");
    // Backspace deletes the selection: the completion, leaving what was typed.
    await typeIn(input, "shop", "deleteContentBackward");
    expect(input.value).toBe("shop");
    await typeIn(input, "sho", "deleteContentBackward");
    expect(input.value).toBe("sho");
    await typeIn(input, "shop");
    expect(input.value).toBe("shop.example/cart");
    expect(asked.map(({ complete }) => complete)).toEqual([true, false, false, true]);
  });

  it("opens what Alt+Enter takes in a new tab beside this one", async () => {
    const { commands, input } = mount(() => Promise.resolve([SHOP_CART]));
    await typeIn(input, "shop.example/ca");
    pressEnter(input, { altKey: true });
    expect(commands).toEqual([
      { _tag: "open", input: "https://shop.example/cart", beside: TAB.ref },
    ]);
  });

  it("opens what Shift+Enter takes in a new window, as private as the tab", async () => {
    const { commands, input } = mount(() => Promise.resolve([SHOP_CART]), {
      tab: { ...TAB, private: true },
    });
    await typeIn(input, "shop.example/ca");
    press(input, "Enter", { shiftKey: true });
    expect(commands).toEqual([
      { _tag: "newWindow", input: "https://shop.example/cart", kind: "private" },
    ]);
  });

  it("goes to the word typed as a .com site with Ctrl+Enter, whatever is suggested", async () => {
    const { commands, input } = mount(() => Promise.resolve([SHOP_CART]));
    await typeIn(input, "shop");
    pressEnter(input, { ctrlKey: true });
    expect(commands).toEqual([{ _tag: "go", tab: TAB.ref, input: "www.shop.com" }]);
  });

  it("searches with an engine by its shortcut after Tab, and goes back to the text on Backspace", async () => {
    const { asked, commands, input } = mount(() => Promise.resolve([]));
    await typeIn(input, "bing.com");
    press(input, "Tab");
    expect(input.value).toBe("");
    expect(container.textContent).toContain("Search Bing");
    await typeIn(input, "pão de queijo");
    expect(asked.at(-1)).toEqual({
      text: "pão de queijo",
      complete: true,
      on: TAB.ref,
      keyword: "bing",
      bookmarks: [],
      searches: false,
    });
    // Before the list arrives, Enter searches with that engine.
    pressEnter(input);
    expect(commands).toEqual([
      { _tag: "go", tab: TAB.ref, input: "https://www.bing.com/search?q=p%C3%A3o+de+queijo" },
    ]);
  });

  it("searches with an engine as a space is typed after its shortcut, until Backspace at the start", async () => {
    const { asked, input } = mount(() => Promise.resolve([]));
    await typeIn(input, "vo ");
    expect(input.value).toBe("");
    expect(asked.at(-1)?.keyword).toBe("custom-1");
    await typeIn(input, "bolo");
    act(() => input.setSelectionRange(0, 0));
    press(input, "Backspace");
    expect(input.value).toBe("vo bolo");
    expect([input.selectionStart, input.selectionEnd]).toEqual([2, 2]);
    expect(asked.at(-1)).toEqual({
      text: "vo bolo",
      complete: false,
      on: TAB.ref,
      keyword: null,
      bookmarks: [],
      searches: false,
    });
  });

  it("sends the bookmarks that hold what is typed, and none while searching by a shortcut", async () => {
    const { asked, input } = mount(() => Promise.resolve([]), { bookmarks: LIBRARY });
    await typeIn(input, "bolo vó");
    expect(asked.at(-1)?.bookmarks).toEqual([
      { url: "https://receitas.example/bolo", title: "Bolo da vó" },
    ]);
    await typeIn(input, "vo ");
    await typeIn(input, "bolo");
    expect(asked.at(-1)?.bookmarks).toEqual([]);
  });

  it("lists the engine's searches once the typing pauses, unless the person moved in the list", async () => {
    const verbatim: BrowserSuggestion = {
      _tag: "search",
      text: "pão",
      engine: STATE.addressBar.engine,
      url: "https://www.google.com/search?q=p%C3%A3o",
    };
    const suggested: BrowserSuggestion = {
      ...verbatim,
      text: "pão de queijo",
      url: "https://www.google.com/search?q=p%C3%A3o+de+queijo",
    };
    const { searched, input } = mount((_, searches) =>
      Promise.resolve(searches ? [verbatim, suggested] : [verbatim, SHOP_CART]),
    );
    await typeIn(input, "pão");
    expect(searched).toEqual([]);
    await pause();
    expect(searched.map(({ text }) => text)).toEqual(["pão"]);
    expect(container.textContent).toContain("pão de queijo");
    // Moved to a row, the person keeps the list they move in.
    await typeIn(input, "pãoz");
    press(input, "ArrowDown");
    await pause();
    expect(searched.map(({ text }) => text)).toEqual(["pão", "pãoz"]);
    expect(container.textContent).not.toContain("pão de queijo");
  });

  it("never asks the engine from a private tab", async () => {
    const { searched, input } = mount(() => Promise.resolve([]), {
      tab: { ...TAB, private: true },
    });
    await typeIn(input, "pão");
    await pause();
    expect(searched).toEqual([]);
  });

  it("forgets a page visited with Shift+Delete, which leaves the list", async () => {
    const other: BrowserSuggestion = { ...SHOP_CART, url: "https://shop.example/a", title: "A" };
    const { commands, input } = mount(() => Promise.resolve([SHOP_CART, other]));
    await typeIn(input, "shop.example/");
    press(input, "ArrowDown");
    press(input, "Delete", { shiftKey: true });
    expect(commands).toEqual([{ _tag: "forgetVisit", url: "https://shop.example/a" }]);
    expect(container.querySelectorAll("[role=option]")).toHaveLength(1);
  });

  it("answers arithmetic typed on the search for it", async () => {
    const { input } = mount((text) =>
      Promise.resolve([
        {
          _tag: "search",
          text,
          engine: STATE.addressBar.engine,
          url: "https://www.google.com/search?q=x",
        },
      ]),
    );
    await typeIn(input, "(2+3)*4^2");
    expect(container.querySelector("[role=option]")?.textContent).toContain("(2+3)*4^2 = 80");
  });

  it("keeps what is typed while its menu is open, and has the app paste into it", async () => {
    const { commands, input } = mount(() => Promise.resolve([]));
    await typeIn(input, "bolo");
    await rightClick(input);
    expect(input.value).toBe("bolo");
    await act(async () => row("Paste").click());
    expect(commands).toEqual([{ _tag: "editField", edit: "paste" }]);
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe("bolo");
  });

  it("names the paste that goes by what the clipboard holds", async () => {
    const { commands, input } = mount(() => Promise.resolve([]), { clipboard: "words" });
    await typeIn(input, "bolo");
    await rightClick(input);
    await act(async () => row("Paste and search").click());
    expect(commands).toEqual([{ _tag: "pasteAndGo", tab: TAB.ref }]);
  });

  it("offers no paste for a clipboard without text", async () => {
    const { input } = mount(() => Promise.resolve([]), { clipboard: "none" });
    await typeIn(input, "bolo");
    await rightClick(input);
    expect(row("Paste").getAttribute("aria-disabled")).toBe("true");
    expect(row("Paste and go").getAttribute("aria-disabled")).toBe("true");
  });

  it("shows the whole address only when the person asked for it", () => {
    const tab = { ...TAB, url: "https://www.example.com/a?b=1" };
    mount(() => Promise.resolve([]), { tab });
    expect(container.textContent).toContain("example.com/a?b=1");
    expect(container.textContent).not.toContain("https://");
    mount(() => Promise.resolve([]), { tab, addressBar: { ...STATE.addressBar, fullUrls: true } });
    expect(container.textContent).toContain("https://www.example.com/a?b=1");
  });
});
