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

vi.mock("../preferences/preferences", () => ({
  usePreferences: () => ({ appearance: "system", language: "en", theme: "light" }),
}));
vi.mock("../lib/motion", () => ({ reducedMotion: () => true, play: () => null }));

const rowButton = <button type="button" />;

/** The app with no conversation open. */
function Harness() {
  const source = useSampleSource();
  return (
    <AiSessionProvider>
      <Shell
        data={source.data}
        intents={source.intents}
        browser={source.browser}
        navigation={{
          selected: null,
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

let root: Root;
let container: HTMLElement;

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createTestRoot(container);
  await act(async () => root.render(<Harness />));
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  globalThis.IS_REACT_ACT_ENVIRONMENT = undefined;
});

const rows = () => [...container.querySelectorAll<HTMLElement>("[data-roster-row]")];
const keyOf = (element: Element | null | undefined) =>
  element instanceof HTMLElement ? element.dataset["rosterRow"] : undefined;

const row = (selector: string) => {
  const found = container.querySelector<HTMLElement>(selector);
  if (found === null) throw new Error(`The roster has no ${selector}.`);
  return found;
};
/** Pinned, so it stays in the strip whatever section it goes to. */
const pinned = `[data-roster-row*="${ids.scout}"]`;
/** In the main list, which it leaves for a section. */
const listed = `li [data-roster-row^="bot"]`;

const named = (selector: string, name: string) => {
  const found = [...document.querySelectorAll<HTMLElement>(selector)].find((each) =>
    each.textContent.includes(name),
  );
  if (found === undefined) throw new Error(`No ${selector} says ${name}.`);
  return found;
};

/** Opens a row's menu from its button, as the keyboard does. */
const openMenu = (row: HTMLElement) =>
  act(async () => {
    const button = row.parentElement?.querySelector<HTMLElement>("[aria-haspopup=menu]");
    button?.focus();
    button?.click();
  });

const choose = (item: HTMLElement) => act(async () => item.click());

describe("the keyboard's place in the roster", () => {
  it.each([pinned, listed])(
    "goes to the next row when its own menu takes %s away",
    async (which) => {
      const from = row(which);
      const next = keyOf(rows()[rows().indexOf(from) + 1]);
      await openMenu(from);
      await choose(named("[role=menuitem]", "Move behind the scenes"));
      expect(from.isConnected).toBe(false);
      await vi.waitFor(() => expect(keyOf(document.activeElement)).toBe(next));
    },
  );

  it("goes to the next row once the question that deletes the row has closed", async () => {
    const from = row(listed);
    const next = keyOf(rows()[rows().indexOf(from) + 1]);
    await openMenu(from);
    await choose(named("[role=menuitem]", "More"));
    await choose(named("[role=menuitem]", "Delete"));
    await choose(named("[role=alertdialog] button", "Delete"));
    expect(from.isConnected).toBe(false);
    await vi.waitFor(() => expect(keyOf(document.activeElement)).toBe(next));
  });

  it.each([pinned, listed])("goes to the name of the section made from %s", async (which) => {
    await openMenu(row(which));
    await choose(named("[role=menuitem]", "Move to section"));
    await choose(named("[role=menuitem]", "New section"));
    await vi.waitFor(() => {
      expect(document.querySelector("[data-base-ui-portal]")).toBeNull();
      expect(container.querySelector("[aria-label='Section name']")).not.toBeNull();
    });
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Section name");

    await act(async () =>
      document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      ),
    );
    expect(document.activeElement).toBe(named("button[aria-expanded]", "New section"));
  });

  it("goes to the next row when the row is pinned to a strip scrolled out of view", async () => {
    const rects = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        return new DOMRect(0, this.closest("[data-pinned-strip]") === null ? 0 : -500, 100, 50);
      });
    const from = row(listed);
    const next = keyOf(rows()[rows().indexOf(from) + 1]);
    await openMenu(from);
    await choose(named("[role=menuitem]", "Pin"));
    expect(from.isConnected).toBe(false);
    await vi.waitFor(() => expect(keyOf(document.activeElement)).toBe(next));
    rects.mockRestore();
  });

  it("goes to the next row behind the scenes when one is brought back from there", async () => {
    await choose(named("button", "Behind the scenes"));
    const next = container.querySelectorAll("[data-roster-place]")[1]?.querySelector("a, button");
    const button = named("button[aria-label^='Bring']", "Bring back");
    button.focus();
    await choose(button);
    expect(button.isConnected).toBe(false);
    await vi.waitFor(() => expect(document.activeElement).toBe(next));
  });
});
