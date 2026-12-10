// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment happy-dom
import { AiSessionProvider } from "@j3-bots/client-runtime/react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createTestRoot } from "../../app/testRoot";
import { ids } from "../../gallery/sample";
import { useSampleSource } from "../../gallery/sampleSource";
import { Shell } from "../../shell/Shell";
import { telegramHistory } from "./deferred";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

// The stored preferences follow the system's theme, which a page reads off `window` as it loads.
vi.mock("../../preferences/preferences", () => ({
  usePreferences: () => ({ appearance: "system", language: "en", theme: "light" }),
}));
vi.mock("../../lib/motion", () => ({ reducedMotion: () => true, play: () => null }));

const rowButton = <button type="button" />;

/** Juniper's conversation with its Telegram history open, and what its draft quotes. */
function Harness() {
  const source = useSampleSource();
  const quotes = source.data.draft({ _tag: "conversation", botId: ids.juniper }).quotes;
  return (
    <AiSessionProvider>
      <Shell
        data={source.data}
        intents={source.intents}
        browser={source.browser}
        keyboard={false}
        navigation={{
          selected: { _tag: "bot", botId: ids.juniper },
          detailsOpen: false,
          select: () => {},
          setDetailsOpen: () => {},
          detailsPage: "main",
          showDetailsPage: () => {},
          telegramOpen: true,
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
      <ul data-draft-quotes="">
        {quotes.map((quote) => (
          <li key={quote.entryId}>
            {quote.channel ?? "app"}: {quote.entryId}
          </li>
        ))}
      </ul>
    </AiSessionProvider>
  );
}

/** Every element observed is as wide as a desktop window: the history shows beside the conversation. */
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

let root: Root;
let container: HTMLElement;

// Here when its button is pressed, as the app fetches it once the page is idle.
beforeAll(async () => {
  await telegramHistory.preload();
});

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", WideObserver);
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createTestRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  globalThis.IS_REACT_ACT_ENVIRONMENT = undefined;
  vi.unstubAllGlobals();
});

const history = () => {
  const pane = document.querySelector<HTMLElement>("[data-slot='telegram-history']");
  if (pane === null) throw new Error("The Telegram history is not shown.");
  return pane;
};

const buttons = (within: HTMLElement, name: string) =>
  [...within.querySelectorAll("button")].filter(
    (button) => button.getAttribute("aria-label") === name || button.textContent === name,
  );

describe("a bot's Telegram history", () => {
  it("is read only: no composer, and no reactions or replies of the app's", async () => {
    await act(async () => root.render(<Harness />));
    const pane = history();
    expect(pane.textContent).toContain("You write to Juniper in Telegram.");
    expect(pane.querySelector("[contenteditable], textarea")).toBeNull();
    expect(buttons(pane, "React")).toHaveLength(0);
    expect(buttons(pane, "Reply")).toHaveLength(0);
    // The question waiting there is answered here, and says it closes there too.
    expect(pane.textContent).toContain("Answering here closes it in Telegram too.");
  });

  it("puts Reply in app's quote, marked as from Telegram, in the app conversation's draft", async () => {
    await act(async () => root.render(<Harness />));
    const [reply] = buttons(history(), "Reply in app").slice(-1);
    if (reply === undefined) throw new Error("No message offers Reply in app.");
    act(() => reply.click());
    const drafted = container.querySelector("[data-draft-quotes]")?.textContent ?? "";
    expect(drafted).toMatch(/^telegram: /);
  });
});
