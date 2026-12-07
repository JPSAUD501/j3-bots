// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment happy-dom
import type {
  BrowserSuggestion,
  BrowserSuggestRequest,
  DesktopBrowserCommand,
} from "@j3-bots/desktop-bridge";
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
 * each text typed: an answer left pending is one still on its way. What it
 * asked for and the commands it sent are kept.
 */
function mount(answer: (text: string) => Promise<ReadonlyArray<BrowserSuggestion>>) {
  const asked: Array<BrowserSuggestRequest> = [];
  const commands: Array<DesktopBrowserCommand> = [];
  const bridge = {
    ...sampleDesktopBrowser(STATE),
    suggest: (request: BrowserSuggestRequest) => {
      asked.push(request);
      return answer(request.text);
    },
  };
  const addressRef = createRef<HTMLInputElement>();
  act(() =>
    root.render(
      <AddressBar
        bridge={bridge}
        tab={TAB}
        command={(command) => commands.push(command)}
        addressBar={STATE.addressBar}
        addressRef={addressRef}
        mac={false}
        onCover={() => {}}
      />,
    ),
  );
  const input = container.querySelector("input");
  if (input === null) throw new Error("The address bar has no field.");
  return { asked, commands, input };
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
    expect(asked).toEqual([{ text: "s", complete: true, on: TAB.ref, keyword: null }]);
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
      { _tag: "open", input: "https://shop.example/cart", private: TAB.private, beside: TAB.ref },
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
    expect(asked.at(-1)).toEqual({ text: "vo bolo", complete: false, on: TAB.ref, keyword: null });
  });
});
