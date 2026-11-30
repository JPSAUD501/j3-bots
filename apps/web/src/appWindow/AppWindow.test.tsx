// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment happy-dom
import type { BotAppSummary } from "@j3-bots/contracts";
import { act } from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { RosterProvider } from "../app/context";
import { createTestRoot } from "../app/testRoot";
import { botAppBlock } from "../components/apps/deferred";
import { SAMPLE_NOW, sampleTeam } from "../gallery/sample";
import { sampleAppIds, sampleBotApps, sampleBotAppServer } from "../gallery/sampleBotApps";
import { AppWindow } from "./AppWindow";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

vi.mock("../preferences/preferences", () => ({
  usePreferences: () => ({ appearance: "system", language: "en", theme: "light" }),
}));
vi.mock("../lib/motion", () => ({ reducedMotion: () => true, play: () => null }));

let container: HTMLElement;
let root: Root;

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  // As in the window, where it is fetched as the page starts.
  await botAppBlock.preload();
  container = document.createElement("div");
  document.body.append(container);
  root = createTestRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const team = sampleTeam(SAMPLE_NOW);
const shopping = sampleBotApps.find((app) => app.id === sampleAppIds.shopping);
if (shopping === undefined) throw new Error("The sample has no shopping list.");

/** The window of the shopping list, over the library `apps`, as it is now. */
const showWith = async (apps: ReadonlyArray<BotAppSummary> | null) => {
  const access = sampleBotAppServer(
    () => apps ?? [],
    () => {},
  );
  await act(async () =>
    root.render(
      <RosterProvider roster={team.roster} engine={null} apps={apps}>
        <AppWindow appId={sampleAppIds.shopping} apps={apps} access={access} />
      </RosterProvider>,
    ),
  );
};

const status = () =>
  [...container.querySelectorAll('[role="status"]')].map((each) => each.textContent);

describe("an app in its own window", () => {
  it("is named after its app, and says quietly once the app is deleted, keeping its header", async () => {
    await showWith(sampleBotApps);
    expect(document.title).toBe("Shopping list");
    expect(container.querySelector("figcaption")?.textContent).toContain("Shopping list");
    expect(status()).not.toContain("This app was deleted.");

    await showWith(sampleBotApps.filter((app) => app.id !== shopping.id));
    expect(container.querySelector("figcaption")?.textContent).toContain("Shopping list");
    expect(status()).toContain("This app was deleted.");
    expect(container.querySelector("iframe")).toBeNull();
  });

  it("waits for the library, then says so when the app is already gone", async () => {
    await showWith(null);
    expect(status()).toEqual(["Loading the apps…"]);
    await showWith([]);
    expect(status()).toEqual(["This app was deleted."]);
  });
});
