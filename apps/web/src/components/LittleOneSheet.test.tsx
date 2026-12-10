// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment happy-dom
import { AiSessionProvider } from "@j3-bots/client-runtime/react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createTestRoot } from "../app/testRoot";
import { ids } from "../gallery/sample";
import { useSampleSource } from "../gallery/sampleSource";
import { Shell } from "../shell/Shell";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

// The stored preferences follow the system's theme, which a page reads off `window` as it loads.
vi.mock("../preferences/preferences", () => ({
  usePreferences: () => ({ appearance: "system", language: "en", theme: "light" }),
}));
vi.mock("../lib/motion", () => ({ reducedMotion: () => true, play: () => null }));

const rowButton = <button type="button" />;

/** Scout's conversation, its turn under way with little ones at work (gallery/sampleLittleOnes). */
function Harness() {
  const source = useSampleSource();
  return (
    <AiSessionProvider>
      <Shell
        data={source.data}
        intents={source.intents}
        browser={source.browser}
        keyboard={false}
        navigation={{
          selected: { _tag: "bot", botId: ids.scout },
          detailsOpen: false,
          select: () => {},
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

/** Every element observed is as wide as a desktop window: what a little one did shows beside the conversation. */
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

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", WideObserver);
  // As a browser without Web Locks, and without a visual viewport: happy-dom has neither.
  Object.defineProperty(navigator, "locks", { configurable: true, get: () => undefined });
  vi.stubGlobal("visualViewport", null);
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
  Reflect.deleteProperty(navigator, "locks");
});

const named = (name: string, within: ParentNode = document) =>
  [...within.querySelectorAll("button")].filter(
    (button) => button.getAttribute("aria-label") === name,
  );

const press = (name: string, within: ParentNode = document) => {
  const [button] = named(name, within);
  if (button === undefined) throw new Error(`No button named "${name}".`);
  act(() => button.click());
};

const sheet = () => {
  const found = document.querySelector<HTMLElement>("[data-slot='little-one']");
  if (found === null) throw new Error("What a little one did is not shown.");
  return found;
};

describe("what a bot's little one did", () => {
  it("opens from the little one under the bot's face, to read: its task, its steps and what it found", async () => {
    await act(async () => root.render(<Harness />));
    // Beside it, one whose history cannot be read stays as it was: it opens nothing.
    expect(document.querySelector(".little-ones")?.textContent).toContain("Comparing prices");
    expect(named("See what Comparing prices did")).toHaveLength(0);
    press("See what Checking the shop’s stock did");
    const shown = sheet();
    expect(shown.querySelector("h2")?.textContent).toBe("Checking the shop’s stock");
    expect(shown.textContent).toContain("Still working");
    expect(shown.textContent).toContain(
      "Check which of these three e-bikes the bike shop has in stock, and in which sizes:",
    );
    expect(shown.textContent).toContain("Searched its files");
    // It works still: it has found nothing yet.
    expect(shown.textContent).toContain("Nothing yet.");
    // Nobody writes to a little one.
    expect(shown.querySelector("[contenteditable], textarea, input")).toBeNull();
  });

  it("opens each of its own little ones whose history can be read, with the way back", async () => {
    await act(async () => root.render(<Harness />));
    press("See what Checking the shop’s stock did");
    press("See what Asking the other branch did", sheet());
    expect(sheet().querySelector("h2")?.textContent).toBe("Asking the other branch");
    expect(sheet().textContent).toContain("4 earlier steps not shown");
    expect(sheet().textContent).toContain("Test rides on Saturday run from 9:00 to 12:00.");
    // One whose history cannot be read is listed, and does not open.
    expect(sheet().textContent).toContain("Calling the branch");
    expect(named("See what Calling the branch did")).toHaveLength(0);

    press("See what Checking Saturday hours did", sheet());
    expect(sheet().textContent).toContain("What this little one did can’t be shown.");
    press("See what Asking the other branch did", sheet().querySelector("header") ?? sheet());
    expect(sheet().querySelector("h2")?.textContent).toBe("Asking the other branch");
  });
});
