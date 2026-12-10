// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment happy-dom
import { AiSessionProvider } from "@j3-bots/client-runtime/react";
import type { RosterItemKey } from "@j3-bots/contracts";
import { act } from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createTestRoot } from "../app/testRoot";
import { ids } from "../gallery/sample";
import { useSampleSource } from "../gallery/sampleSource";
import { Shell } from "./Shell";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

vi.mock("../preferences/preferences", () => ({
  usePreferences: () => ({ appearance: "system", language: "en", theme: "light" }),
}));
vi.mock("../lib/motion", () => ({ reducedMotion: () => true, play: () => null }));

const rowButton = <button type="button" />;

/** The app on Scout's conversation, its keys on. */
function Harness({
  select,
  detailsOpen = false,
}: {
  select: (key: RosterItemKey | null) => void;
  detailsOpen?: boolean;
}) {
  const source = useSampleSource();
  return (
    <AiSessionProvider>
      <Shell
        data={source.data}
        intents={source.intents}
        browser={source.browser}
        keyboard
        navigation={{
          selected: { _tag: "bot", botId: ids.scout },
          detailsOpen,
          select,
          setDetailsOpen: () => {},
          detailsPage: "main",
          showDetailsPage: () => {},
          telegramOpen: false,
          setTelegramOpen: () => {},
          browser: null,
          setBrowser: () => {},
          keepBrowser: () => {},
          openBrowserOf: () => {},
          rowLink: () => rowButton,
          at: null,
          openMessage: () => {},
          pair: null,
          openPair: () => {},
          pairLink: () => rowButton,
          apps: null,
          showApps: () => {},
          appsLink: () => rowButton,
        }}
      />
    </AiSessionProvider>
  );
}

let root: Root;
let container: HTMLElement;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createTestRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  globalThis.IS_REACT_ACT_ENVIRONMENT = undefined;
});

const press = (on: Element, init: KeyboardEventInit) =>
  act(() => {
    on.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
  });

const composer = () => {
  const field = container.querySelector<HTMLElement>("[data-composer]");
  if (field === null) throw new Error("The conversation has no composer.");
  return field;
};

describe("the shell's shortcuts under a modal", () => {
  it("act on nothing the open Settings covers, wherever in it the keys are typed", async () => {
    const select = vi.fn<(key: RosterItemKey | null) => void>();
    await act(async () => root.render(<Harness select={select} />));
    // Uncovered, `/` puts the cursor in the composer.
    press(document.body, { key: "/" });
    expect(document.activeElement).toBe(composer());
    composer().blur();

    press(document.body, { key: ",", ctrlKey: true });
    const settings = document.querySelector("[role=dialog]");
    if (settings === null) throw new Error("Settings did not open.");
    // Typed on a spot in the dialog that takes no text, or with the focus left on the page.
    for (const on of [settings, document.body]) {
      press(on, { key: "/" });
      press(on, { key: "ArrowDown", altKey: true });
    }
    expect(document.activeElement).not.toBe(composer());
    expect(select).not.toHaveBeenCalled();
  });
});

/** Every element observed is as wide as a desktop window: the shell lays the details beside the conversation. */
class WideObserver implements ResizeObserver {
  readonly #callback: ResizeObserverCallback;
  constructor(callback: ResizeObserverCallback) {
    this.#callback = callback;
  }
  observe(target: Element) {
    const size = { inlineSize: 1600, blockSize: 900 };
    const entry: ResizeObserverEntry = {
      target,
      contentRect: DOMRectReadOnly.fromRect({ width: 1600, height: 900 }),
      borderBoxSize: [size],
      contentBoxSize: [size],
      devicePixelContentBoxSize: [size],
    };
    queueMicrotask(() => this.#callback([entry], this));
  }
  unobserve() {}
  disconnect() {}
}

describe("`/`", () => {
  beforeEach(() => vi.stubGlobal("ResizeObserver", WideObserver));
  afterEach(() => vi.unstubAllGlobals());

  it("puts the cursor in the composer from the roster, and is for what has the focus beside the conversation", async () => {
    const select = vi.fn<(key: RosterItemKey | null) => void>();
    await act(async () => root.render(<Harness select={select} detailsOpen />));
    const row = container.querySelector("[data-roster-row]");
    if (row === null) throw new Error("The roster has no rows.");
    press(row, { key: "/" });
    expect(document.activeElement).toBe(composer());
    composer().blur();

    // A button in the panel beside the conversation, as a tab of the browser there is.
    const beside = container.querySelector("main[data-slot=conversation] ~ aside button");
    if (beside === null) throw new Error("The details are not beside the conversation.");
    press(beside, { key: "/" });
    expect(document.activeElement).not.toBe(composer());
  });
});
