// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment happy-dom
import { AiSessionProvider } from "@j3-bots/client-runtime/react";
import { SEARCH_PAUSE } from "@j3-bots/client-runtime/presentation";
import type { EntryId, EntryTarget } from "@j3-bots/contracts";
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

/** The app on Scout's conversation, its server searching messages unless `older`. */
function Harness({
  openMessage,
  older = false,
}: {
  openMessage: (target: EntryTarget, entryId: EntryId) => void;
  older?: boolean;
}) {
  const source = useSampleSource();
  return (
    <AiSessionProvider>
      <Shell
        data={older ? { ...source.data, searchMessages: null } : source.data}
        intents={source.intents}
        browser={source.browser}
        keyboard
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
          openMessage,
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

/** Types `text` in the roster's search, then waits as long as the search waits for typing to pause. */
const search = async (text: string) => {
  const field = container.querySelector<HTMLInputElement>("[data-roster-search]");
  if (field === null) throw new Error("The roster has no search.");
  await act(async () => {
    field.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, text);
    field.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
  });
  await act(() => new Promise((done) => setTimeout(done, SEARCH_PAUSE + 50)));
};

const messages = () => container.querySelector<HTMLElement>('[aria-labelledby="roster-messages"]');

describe("searching messages from the roster", () => {
  it("lists the messages found by their conversation, and opens one where it was said", async () => {
    const openMessage = vi.fn<(target: EntryTarget, entryId: EntryId) => void>();
    act(() => root.render(<Harness openMessage={openMessage} />));
    await search("detergent");

    const found = messages();
    if (found === null) throw new Error("The search found no message.");
    const group = found.querySelector<HTMLElement>('[role="group"][aria-label="Juniper"]');
    expect(group?.textContent).toContain("Telegram");
    const hits = [...(group?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
    expect(hits.map((hit) => hit.querySelector("mark")?.textContent)).toEqual([
      "detergent",
      "detergent",
    ]);

    act(() => hits[0]?.click());
    expect(openMessage).toHaveBeenCalledWith(
      { _tag: "telegram", botId: ids.juniper },
      expect.any(String),
    );
  });

  it("finds names alone with a server that does not search messages", async () => {
    act(() => root.render(<Harness openMessage={() => {}} older />));
    await search("detergent");
    expect(container.textContent).toContain("Nothing matches “detergent”");

    await search("Juniper");
    expect(container.querySelector("[data-roster-row]")?.textContent).toContain("Juniper");
  });
});
