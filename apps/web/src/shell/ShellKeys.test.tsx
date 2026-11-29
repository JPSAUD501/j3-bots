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
function Harness({ select }: { select: (key: RosterItemKey | null) => void }) {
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
          detailsOpen: false,
          select,
          setDetailsOpen: () => {},
          browser: null,
          setBrowser: () => {},
          keepBrowser: () => {},
          openBrowserOf: () => {},
          rowLink: () => rowButton,
          pair: null,
          openPair: () => {},
          pairLink: () => rowButton,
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
