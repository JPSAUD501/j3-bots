// @vitest-environment happy-dom
// SPDX-License-Identifier: AGPL-3.0-or-later
import { BotId } from "@j3-bots/contracts";
import type {
  ScreenBar as ScreenBarState,
  ScreenBarCue,
  ScreenBarSaid,
  ScreenLooked,
  ScreenSame,
} from "@j3-bots/desktop-bridge/screen";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createTestRoot } from "../app/testRoot";
import type { DesktopScreen } from "../live/desktopScreen";
import type { Eyes } from "./eyes";
import { ScreenBarLive } from "./ScreenBarLive";

vi.mock("../preferences/preferences", () => ({
  usePreferences: () => ({ appearance: "system", language: "en", theme: "light" }),
}));
const openEyes = vi.hoisted(() => vi.fn<(source: string, lost: () => void) => Promise<Eyes>>());
vi.mock("./eyes", () => ({ openEyes }));

const picture = { width: 2, height: 1, jpeg: Uint8Array.of(1) };
const bar: ScreenBarState = {
  bot: { id: BotId.make("scout"), name: "Scout", avatar: { shape: "dome", color: "tangerine" } },
  phase: { _tag: "ready" },
  stand: { hangs: true, at: { x: 0, y: 0 }, systemDrags: false },
  beside: null,
  balloon: null,
  hears: null,
  acts: true,
  account: null,
  escapeStops: true,
  source: null,
};

/** The app, whose side of the bridge the test plays. */
const appOf = () => {
  let push: (bar: ScreenBarState) => void = () => {};
  let ask: (cue: ScreenBarCue) => void = () => {};
  const said: Array<ScreenBarSaid> = [];
  const looked: Array<ScreenLooked> = [];
  const same: Array<ScreenSame> = [];
  const screen: DesktopScreen = {
    home: () => {},
    open: () => Promise.resolve(false),
    shortcutStatus: () => Promise.resolve(null),
    setShortcut: () => Promise.resolve(null),
    said: (what) => said.push(what),
    looked: (what) => looked.push(what),
    same: (what) => same.push(what),
    onBar: (listener) => {
      push = listener;
      return () => {};
    },
    onCue: (listener) => {
      ask = listener;
      return () => {};
    },
    onMarks: () => () => {},
    notes: () => {},
  };
  return {
    screen,
    said,
    looked,
    same,
    show: (next: ScreenBarState) => act(async () => push(next)),
    cue: (cue: ScreenBarCue) => act(async () => ask(cue)),
  };
};

let container: HTMLElement;
let root: ReturnType<typeof createTestRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.clear();
  openEyes.mockReset();
  container = document.body.appendChild(document.createElement("div"));
  root = createTestRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const open = async () => {
  const app = appOf();
  await act(async () => root.render(<ScreenBarLive app={app.screen} />));
  return app;
};

describe("the bar's page", () => {
  it("answers every cue, with nothing while it has no stream", async () => {
    const app = await open();
    expect(app.said).toEqual([{ _tag: "wanted" }]);
    await app.show(bar);
    await app.cue({ _tag: "look", id: 1, settled: false, window: null });
    await app.cue({ _tag: "same", id: 2, at: { x: 5, y: 5 } });
    expect(app.looked).toEqual([{ id: 1, picture: null }]);
    expect(app.same).toEqual([{ id: 2, same: false }]);
  });

  it("looks through the stream the app named, once it has opened, and lets it go with the run", async () => {
    const app = await open();
    const opening = Promise.withResolvers<Eyes>();
    openEyes.mockReturnValue(opening.promise);
    await app.show({ ...bar, source: "screen:1:0" });
    await app.cue({ _tag: "look", id: 1, settled: true, window: null });
    expect(app.looked).toEqual([]);
    const close = vi.fn();
    await act(async () =>
      opening.resolve({ look: () => Promise.resolve(picture), same: () => true, close }),
    );
    expect(app.looked).toEqual([{ id: 1, picture }]);
    // What the bar shows changes all the time; the stream stays.
    await app.show({ ...bar, source: "screen:1:0", phase: { _tag: "working", doing: "Reading" } });
    expect(openEyes).toHaveBeenCalledTimes(1);
    await app.show(bar);
    expect(close).toHaveBeenCalledTimes(1);
    await app.cue({ _tag: "look", id: 2, settled: true, window: null });
    expect(app.looked.at(-1)).toEqual({ id: 2, picture: null });
  });

  it("says it is blind when the system gives no stream", async () => {
    const app = await open();
    openEyes.mockRejectedValue(new Error("Permission denied"));
    await app.show({ ...bar, source: "screen:1:0" });
    expect(app.said).toContainEqual({ _tag: "blind" });
  });

  it("says once that the bot can only point here, until the person asks for something", async () => {
    const words = "Scout can see and point here, but not click.";
    const app = await open();
    await app.show({ ...bar, acts: false });
    expect(container.textContent).toContain(words);
    act(() => {
      const field = container.querySelector("input");
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
        field,
        "Show me where",
      );
      field?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => container.querySelector("form")?.requestSubmit());
    expect(app.said).toContainEqual({ _tag: "write", text: "Show me where" });
    expect(container.textContent).not.toContain(words);
    act(() => root.unmount());
    root = createTestRoot(container);
    const again = await open();
    await again.show({ ...bar, acts: false });
    expect(container.textContent).not.toContain(words);
  });
});
