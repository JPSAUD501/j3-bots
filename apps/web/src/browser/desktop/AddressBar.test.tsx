// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment happy-dom
import type { BrowserSuggestion, DesktopBrowserCommand } from "@j3-bots/desktop-bridge";
import { act, createRef } from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { createTestRoot } from "../../app/testRoot";
import { sampleDesktopBrowser, sampleDesktopTab } from "../../gallery/sampleDesktopBrowser";
import { AddressBar } from "./AddressBar";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const TAB = sampleDesktopTab("front");
const STATE = {
  tabs: [TAB],
  front: { panel: TAB.ref, window: null },
  windowOpen: false,
  canReopen: false,
  downloads: [],
  history: 0,
  sites: [],
};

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
  const asked: Array<{ readonly text: string; readonly complete: boolean }> = [];
  const commands: Array<DesktopBrowserCommand> = [];
  const bridge = {
    ...sampleDesktopBrowser(STATE),
    suggest: (text: string, complete: boolean) => {
      asked.push({ text, complete });
      return answer(text);
    },
  };
  const addressRef = createRef<HTMLInputElement>();
  act(() =>
    root.render(
      <AddressBar
        bridge={bridge}
        tab={TAB}
        place="panel"
        command={(command) => commands.push(command)}
        addressRef={addressRef}
        onCover={() => {}}
      />,
    ),
  );
  const input = container.querySelector("input");
  if (input === null) throw new Error("The address bar has no field.");
  return { asked, commands, input };
}

/** Types `text` in `input` as the person would, the field's whole value. */
const typeIn = async (input: HTMLInputElement, text: string) => {
  await act(async () => {
    input.focus();
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
};

const pressEnter = (input: HTMLInputElement) =>
  act(() => {
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });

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
              { _tag: "search", text: "shop" },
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
    await typeIn(input, "shop.example/b");
    await typeIn(input, "shop.example/");
    await typeIn(input, "shop.example/c");
    expect(asked).toEqual([
      { text: "shop.example/b", complete: true },
      { text: "shop.example/", complete: false },
      { text: "shop.example/c", complete: true },
    ]);
  });
});
