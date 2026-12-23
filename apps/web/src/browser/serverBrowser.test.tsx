// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment happy-dom
import { AiSessionProvider, useOpenParked } from "@j3-bots/client-runtime/react";
import {
  type BotId,
  type BrowserInput,
  BrowserTabRef,
  type BrowserTabWhere,
  Conflict,
} from "@j3-bots/contracts";
import { act, useState } from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createTestRoot } from "../app/testRoot";
import { ids } from "../gallery/sample";
import { SAMPLE_COMPUTER, sampleBrowser } from "../gallery/sampleBrowser";
import { useSampleSource } from "../gallery/sampleSource";
import { Shell } from "../shell/Shell";
import type { BrowserSource } from "./source";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

// The stored preferences follow the system's theme, which a page reads off `window` as it loads.
vi.mock("../preferences/preferences", () => ({
  usePreferences: () => ({ appearance: "system", language: "en", theme: "light" }),
}));
vi.mock("../lib/motion", () => ({ reducedMotion: () => true, play: () => null }));

// The web app against a server whose only browser is its own, as with no desktop app connected:
// it shares its tabs, and no bot is on one yet.

const rowButton = <button type="button" />;

/** The app on a bot's conversation, whose address keeps the browser open as the shell asks. */
function Harness({ browser }: { readonly browser: BrowserSource }) {
  const source = useSampleSource({ sharedBrowser: true });
  const [botId, setBotId] = useState<BotId>(ids.juniper);
  const [target, setTarget] = useState<BrowserTabRef | "front" | null>(null);
  return (
    <AiSessionProvider>
      <Shell
        data={source.data}
        intents={source.intents}
        browser={browser}
        keyboard={false}
        navigation={{
          selected: { _tag: "bot", botId },
          detailsOpen: false,
          select: () => {},
          setDetailsOpen: () => {},
          detailsPage: "main",
          showDetailsPage: () => {},
          telegramOpen: false,
          setTelegramOpen: () => {},
          browser: target,
          setBrowser: setTarget,
          keepBrowser: setTarget,
          openBrowserOf: (bot, tab) => {
            setBotId(bot);
            setTarget(tab);
          },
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

/** Every element observed is `width` wide: the shell takes the layout of a window that wide. */
const observerAt = (width: number) =>
  class implements ResizeObserver {
    readonly #callback: ResizeObserverCallback;
    constructor(callback: ResizeObserverCallback) {
      this.#callback = callback;
    }
    observe(target: Element) {
      const size = { inlineSize: width, blockSize: 800 };
      const entry: ResizeObserverEntry = {
        target,
        contentRect: DOMRectReadOnly.fromRect({ width, height: 800 }),
        borderBoxSize: [size],
        contentBoxSize: [size],
        devicePixelContentBoxSize: [size],
      };
      queueMicrotask(() => this.#callback([entry], this));
    }
    unobserve() {}
    disconnect() {}
  };

let root: Root;
let container: HTMLElement;

beforeEach(() => {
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

/** Lets what was asked settle: the viewer's code arriving, a tab opening, the shell measuring. */
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));

const button = (name: string, within: ParentNode = document) => {
  const found = [...within.querySelectorAll("button")].find(
    (each) => each.getAttribute("aria-label") === name || each.textContent?.trim() === name,
  );
  if (found === undefined) throw new Error(`No button named "${name}".`);
  return found;
};

/** The browser over the shell: the wide viewer or the live view. */
const viewer = () => {
  const dialog = document.querySelector<HTMLElement>("section[aria-labelledby]");
  if (dialog === null) throw new Error("The browser is not open.");
  return dialog;
};

/** The browser, once its code has come: the app fetches it as it first opens. */
const viewerOpened = async () => {
  for (let tries = 0; tries < 100; tries++) {
    const dialog = document.querySelector<HTMLElement>("section[aria-labelledby]");
    if (dialog !== null) return dialog;
    await settle();
  }
  return viewer();
};

/** Waits until `check` holds, as the sample's browser takes its time. */
const until = async (check: () => boolean) => {
  for (let tries = 0; tries < 200 && !check(); tries++) await settle();
  expect(check()).toBe(true);
};

/** The app at `width`, with the browser opened from the globe, which `label` names. */
const openFromGlobe = async (width: number, browser: BrowserSource, label = "Open browser") => {
  vi.stubGlobal("ResizeObserver", observerAt(width));
  await act(async () => root.render(<Harness browser={browser} />));
  await settle();
  act(() => button(label).click());
  return viewerOpened();
};

describe("the server's browser on the web, with no bot on a tab", () => {
  it("opens from the globe in a wide window, and New tab opens a tab to type an address in", async () => {
    const open = await openFromGlobe(1600, sampleBrowser([], { shared: true }));
    expect(open.textContent).toContain("No tab is open.");

    act(() => button("New tab", open).click());
    await settle();
    const address = viewer().querySelector<HTMLInputElement>("input[aria-label='Address']");
    expect(address?.value).toBe("");
    expect(document.activeElement).toBe(address);
    // The tabs menu counts the tab, and offers another and closing this one.
    act(() => button("1 tab", viewer()).click());
    await settle();
    const menu = document.querySelector<HTMLElement>("[data-slot='menu-popup']");
    expect(menu?.textContent).toContain("New tab");
    expect(menu?.textContent).toContain("Close this tab");
  });

  it("opens from the globe in a phone's window, and New tab opens the address typed", async () => {
    const open = await openFromGlobe(400, sampleBrowser([], { shared: true }));
    expect(open.textContent).toContain("No tab is open.");

    act(() => button("New tab", open).click());
    await settle();
    const field = document.querySelector<HTMLInputElement>("input[type='url']");
    if (field === null) throw new Error("New tab asks for no address.");
    act(() => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      set?.call(field, "example.com");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => field.form?.requestSubmit());
    await settle();
    expect(viewer().textContent).not.toContain("No tab is open.");
    expect(button("1 tab", viewer())).toBeDefined();
  });

  it.each([
    ["a phone's window", 400],
    ["a wide window", 1600],
  ])("says the browser is being prepared until a first tab opens, in %s", async (_, width) => {
    const sample = sampleBrowser([], { shared: true });
    // The server fetches its browser first: the tab opens once that is done.
    let fetched = () => {};
    const fetching: BrowserSource = {
      ...sample,
      openBrowserTab: (url) =>
        new Promise((resolve) => {
          fetched = () => void sample.openBrowserTab(url).then(resolve);
        }),
    };
    const open = await openFromGlobe(width, fetching);
    act(() => button("New tab", open).click());
    await settle();
    // A phone asks for the address first.
    const field = document.querySelector<HTMLInputElement>("input[type='url']");
    if (field !== null) {
      act(() => {
        const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
        set?.call(field, "example.com");
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
      act(() => field.form?.requestSubmit());
      await settle();
    }
    const statuses = [...viewer().querySelectorAll("[role='status']")].map(
      (each) => each.textContent,
    );
    expect(statuses).toContain("Preparing the browser…");

    act(() => fetched());
    await settle();
    expect(viewer().textContent).not.toContain("Preparing the browser…");
    expect(button("1 tab", viewer())).toBeDefined();
  });

  it.each([
    ["a phone's window", 400],
    ["a wide window", 1600],
  ])("opens a page its computer left once the person asks, in %s", async (_, width) => {
    const open = await openFromGlobe(
      width,
      sampleBrowser([ids.scout], {
        shared: true,
        paused: { kind: "parked", opens: "asked", device: SAMPLE_COMPUTER.id },
      }),
      "Open Scout’s browser",
    );
    // The card comes with the list of tabs, before the page's own view: a press then counts too.
    await until(() => open.textContent?.includes("It was open on Studio computer") === true);
    act(() => button("Open the page", open).click());
    await until(() => open.textContent?.includes("Opening the page…") === true);
    await until(() => open.textContent?.includes("Opening the page…") === false);
    expect(open.textContent).not.toContain("This page is paused");
  });

  it("opens a page that waited unused by itself, with no word of a pause", async () => {
    const sample = sampleBrowser([ids.scout], {
      shared: true,
      paused: { kind: "parked", opens: "now" },
    });
    const open = await openFromGlobe(400, sample, "Open Scout’s browser");
    expect(open.textContent).toContain("Opening the page…");
    await until(() => open.textContent?.includes("Opening the page…") === false);
    expect(open.textContent).not.toContain("This page is paused");
  });

  it("says why when no browser can open a tab, and what would let it", async () => {
    const refusing: BrowserSource = {
      ...sampleBrowser([], { shared: true }),
      openBrowserTab: () =>
        Promise.resolve({
          _tag: "failed",
          failure: { _tag: "refused", error: new Conflict({ reason: "browser-unavailable" }) },
        }),
    };
    const open = await openFromGlobe(1600, refusing);
    act(() => button("New tab", open).click());
    await settle();
    expect(viewer().querySelector("[role='alert']")?.textContent).toBe(
      "No browser can open a tab now. Open J3 Bots on a computer, or set up the server’s browser.",
    );
  });
});

describe("a press for a paused page", () => {
  const view = { send: vi.fn<(input: BrowserInput) => void>() };
  const tab = BrowserTabRef.make("tab-news");

  function Page(props: { readonly where: BrowserTabWhere; readonly connected: boolean }) {
    const press = useOpenParked({
      tab,
      where: props.where,
      view,
      state: {
        status: { _tag: props.connected ? "live" : "reconnecting" },
        viewport: null,
        control: null,
        where: props.where,
      },
    });
    return (
      <button type="button" onClick={press}>
        Open
      </button>
    );
  }
  const show = (where: BrowserTabWhere, connected: boolean) =>
    act(() => root.render(<Page where={where} connected={connected} />));

  it("is sent again once the connection it was made on is back, until the page opens or fails", () => {
    view.send.mockClear();
    show({ kind: "parked", opens: "asked" }, true);
    act(() => button("Open").click());
    expect(view.send).toHaveBeenCalledTimes(1);
    // The server gives the opening up as the phone goes, and says so once it is back.
    show({ kind: "parked", opens: "opening" }, true);
    show({ kind: "parked", opens: "opening" }, false);
    show({ kind: "parked", opens: "asked" }, true);
    expect(view.send).toHaveBeenCalledTimes(2);

    show({ kind: "parked", opens: "asked", problem: "browser-full" }, true);
    show({ kind: "parked", opens: "asked" }, false);
    show({ kind: "parked", opens: "asked" }, true);
    expect(view.send).toHaveBeenCalledTimes(2);
  });
});
