// @vitest-environment happy-dom
// SPDX-License-Identifier: AGPL-3.0-or-later
import { BotId } from "@j3-bots/contracts";
import type {
  ScreenBar as ScreenBarState,
  ScreenBarSaid,
  ScreenPhase,
} from "@j3-bots/desktop-bridge/screen";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createTestRoot } from "../app/testRoot";
import { screenConsent } from "./consent";
import type { EarsState } from "./ears";
import { questionBeside } from "./question";
import { ScreenBar } from "./ScreenBar";

vi.mock("../preferences/preferences", () => ({
  usePreferences: () => ({ appearance: "system", language: "en", theme: "light" }),
}));

const nothing = () => {};
const off: EarsState = { _tag: "off", why: null };
const on: EarsState = {
  _tag: "on",
  level: { open: () => ({ read: () => 0, close: nothing }) },
  by: "ChatGPT",
  takes: true,
  worded: 0,
};
const spoke: EarsState = { ...on, worded: 1 };
const barOf = (phase: ScreenPhase, changes: Partial<ScreenBarState> = {}): ScreenBarState => ({
  bot: { id: BotId.make("scout"), name: "Scout", avatar: { shape: "dome", color: "tangerine" } },
  phase,
  stand: { hangs: true, at: { x: 0, y: 0 }, systemDrags: false },
  beside: null,
  balloon: null,
  hears: { live: "ChatGPT", phrases: null },
  acts: true,
  account: "ChatGPT",
  escapeStops: true,
  source: null,
  ...changes,
});
const working = barOf({ _tag: "working", doing: "Reading the invoice" });

let container: HTMLElement;
let root: ReturnType<typeof createTestRoot>;
let said: Array<ScreenBarSaid>;
const wrote = vi.fn();
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  said = [];
  wrote.mockClear();
  container = document.body.appendChild(document.createElement("div"));
  root = createTestRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const show = (bar: ScreenBarState, focus = 0, ears: EarsState = off) =>
  act(() =>
    root.render(
      <ScreenBar
        bar={bar}
        ears={ears}
        onMicrophone={nothing}
        onWrote={wrote}
        focus={focus}
        tellsPointsOnly={false}
        said={(what) => said.push(what)}
      />,
    ),
  );
const button = (name: string) =>
  [...container.querySelectorAll("button")].find(
    (one) => (one.getAttribute("aria-label") ?? one.textContent) === name,
  );
const press = (name: string) => act(() => button(name)?.click());
const field = () => container.querySelector("input");
const write = (text: string) =>
  act(() => {
    const input = field();
    if (input === null) throw new Error("The bar shows no field.");
    // As a person's typing sets it, past the value React last gave the field.
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
const key = (target: Element | null, name: string) =>
  act(() => {
    target?.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true }));
  });
const send = () => act(() => container.querySelector("form")?.requestSubmit());

describe("the bar of a bot on the screen", () => {
  it("sends what is written, and says when the field has the keys and when it lets them go", () => {
    show(barOf({ _tag: "ready" }), 1);
    expect(document.activeElement).toBe(field());
    write("  Why is this late? ");
    send();
    expect(said).toEqual([
      { _tag: "typing", on: true },
      { _tag: "typing", on: false },
      { _tag: "write", text: "Why is this late?" },
    ]);
    expect(field()?.value).toBe("");
  });

  it("has no field while it hears, until they begin to type", () => {
    show(barOf({ _tag: "ready" }), 0, on);
    expect(field()).toBeNull();
    key(document.body, "q");
    expect(document.activeElement).toBe(field());
  });

  it("goes back from an empty field to hearing at Escape, and closes at the next", () => {
    show(barOf({ _tag: "ready" }), 1, on);
    key(field(), "Escape");
    expect(field()).toBeNull();
    expect(said).not.toContainEqual({ _tag: "close" });
    key(document.body, "Escape");
    expect(said).toContainEqual({ _tag: "close" });
  });

  it("becomes the field at Write while the bot works, with Stop still there", () => {
    show(working);
    expect(field()).toBeNull();
    act(() => vi.advanceTimersByTime(400));
    press("Write");
    expect(document.activeElement).toBe(field());
    press("Stop");
    expect(said).toContainEqual({ _tag: "stop" });
    key(field(), "Escape");
    expect(field()).toBeNull();
    // The keys went with the field: the bot may press its own again.
    expect(said.at(-1)).toEqual({ _tag: "typing", on: false });
  });

  it("takes the keys at each press of the shortcut, but never over a question", () => {
    show(working, 1);
    expect(document.activeElement).toBe(field());
    act(() => field()?.blur());
    show(working, 2);
    expect(document.activeElement).toBe(field());
    show(barOf({ _tag: "asking", text: "Send it?", told: null, about: null }), 3);
    expect(document.activeElement).toBe(document.body);
  });

  it("closes at Escape only from an empty field at rest", () => {
    show(barOf({ _tag: "ready" }), 1);
    write("Never mind");
    key(field(), "Escape");
    expect(field()?.value).toBe("");
    expect(said).not.toContainEqual({ _tag: "close" });
    key(field(), "Escape");
    expect(said).toContainEqual({ _tag: "close" });
  });

  it("does not take a press meant for Stop, as the question comes up, for an answer", () => {
    show(barOf({ _tag: "asking", text: "Delete these 40 files?", told: null, about: null }));
    press("Yes");
    expect(said).toEqual([]);
    act(() => vi.advanceTimersByTime(400));
    press("Yes");
    expect(said).toEqual([{ _tag: "answer", yes: true }]);
  });

  it("does not take a second press on Send for one on what comes in its place", () => {
    show(working, 1);
    write("And the other");
    act(() => vi.advanceTimersByTime(400));
    press("Send");
    press("Stop");
    press("Write");
    expect(field()).toBeNull();
    show(barOf({ _tag: "ready" }), 2);
    write("And this one");
    act(() => vi.advanceTimersByTime(400));
    press("Send");
    press("Close");
    expect(said.map(({ _tag }) => _tag).filter((tag) => tag !== "typing")).toEqual([
      "write",
      "write",
    ]);
  });

  it("asks beside a part of the screen only once its window is there", async () => {
    await questionBeside.preload();
    const about = { from: { x: 10, y: 10 }, to: { x: 90, y: 40 } };
    const told = "It goes to 212 people.";
    const asking = barOf({ _tag: "asking", text: "Send it?", told, about });
    show(asking);
    act(() => vi.advanceTimersByTime(1_000));
    press("Yes");
    expect(said).toEqual([]);
    show({ ...asking, beside: { side: "below", beak: 44 } });
    act(() => vi.advanceTimersByTime(400));
    press("Yes");
    expect(said).toEqual([{ _tag: "answer", yes: true }]);
  });

  it("goes on from a step only once the person says it is done, or stops there", () => {
    const step = barOf({ _tag: "yours", told: "1 of 2. Open Data.", about: null });
    show(step);
    expect(container.textContent).toContain("1 of 2. Open Data.");
    act(() => vi.advanceTimersByTime(400));
    press("Done");
    press("Stop");
    expect(said).toEqual([{ _tag: "did" }, { _tag: "stop" }]);
  });

  it("asks the next question anew, and takes Escape on it for not now", () => {
    show(barOf({ _tag: "asking", text: "Send it?", told: null, about: null }));
    act(() => vi.advanceTimersByTime(400));
    show(barOf({ _tag: "asking", text: "To everyone?", told: null, about: null }));
    press("Yes");
    expect(said).toEqual([]);
    act(() => vi.advanceTimersByTime(400));
    key(button("Yes") ?? null, "Escape");
    expect(said).toEqual([{ _tag: "answer", yes: false }]);
  });

  it("starts only once macOS allowed what it needs", async () => {
    await screenConsent.preload();
    show(barOf({ _tag: "consent", needs: ["control"], hears: null }));
    press("Let Scout start");
    expect(said).toEqual([]);
    press("Allow");
    expect(said).toEqual([{ _tag: "allow", permission: "control" }]);
    show(barOf({ _tag: "consent", needs: [], hears: null }));
    press("Let Scout start");
    expect(said.at(-1)).toEqual({ _tag: "agree" });
  });

  it("says a problem under the field it opened with, and keeps what is written there", () => {
    show(barOf({ _tag: "opening", asks: false, asked: false }), 1);
    expect(field()?.placeholder).toBe("Getting to your screen");
    write("Why is this late?");
    show(barOf({ _tag: "problem", problem: "offline", again: true }), 1);
    expect(container.textContent).toContain("Your server can’t be reached right now.");
    expect(field()?.value).toBe("Why is this late?");
    act(() => vi.advanceTimersByTime(400));
    press("Try again");
    expect(said).toContainEqual({ _tag: "again" });
    expect(field()?.value).toBe("Why is this late?");
  });

  it("shows a request that waits for the bot to be ready, and takes it back", () => {
    show(barOf({ _tag: "opening", asks: false, asked: true }));
    expect(field()).toBeNull();
    press("Stop");
    expect(said).toEqual([{ _tag: "stop" }]);
  });

  it("does not take a second press on Stop for Close", () => {
    show(working);
    press("Stop");
    show(barOf({ _tag: "stopped" }));
    press("Close");
    expect(said).toEqual([{ _tag: "stop" }]);
    act(() => vi.advanceTimersByTime(400));
    press("Close");
    expect(said).toContainEqual({ _tag: "close" });
  });

  it("holds the bot from when they take the field, and keeps it as the bot begins at what they said before", () => {
    show(barOf({ _tag: "ready" }), 1, on);
    expect(document.activeElement).toBe(field());
    expect(said).toEqual([{ _tag: "typing", on: true }]);
    show(barOf({ _tag: "working", doing: null }), 1, on);
    expect(document.activeElement).toBe(field());
    expect(said).toHaveLength(1);
  });

  it("shows what the bot begins at when they speak over the field they opened once it was stopped", () => {
    show(barOf({ _tag: "stopped" }), 0, on);
    show(barOf({ _tag: "stopped" }), 1, on);
    expect(document.activeElement).toBe(field());
    // Words said before they opened it may come only now.
    show(barOf({ _tag: "stopped" }), 1, spoke);
    expect(document.activeElement).toBe(field());
    show(barOf({ _tag: "working", doing: null }), 1, spoke);
    expect(field()).toBeNull();
  });

  it("holds the bot for one who takes the field while it works, until they speak instead", () => {
    show(working, 0, on);
    show(working, 1, on);
    expect(said).toEqual([{ _tag: "typing", on: true }]);
    show(working, 1, spoke);
    expect(said.at(-1)).toEqual({ _tag: "typing", on: false });
    expect(field()).toBeNull();
  });

  it("keeps what is being written when the bot begins at what was said meanwhile", () => {
    show(barOf({ _tag: "ready" }), 1, on);
    write("And the other");
    show(working, 1, on);
    expect(field()?.value).toBe("And the other");
    expect(document.activeElement).toBe(field());
  });

  it("says why the microphone is off beside what the bot says, until something is asked", () => {
    const balloon = { text: "The total is wrong.", writing: false };
    show(barOf({ _tag: "ready" }, { balloon }), 0, { _tag: "off", why: "denied" });
    expect(container.textContent).toContain("The total is wrong.");
    expect(container.querySelector("[role=alert]")?.textContent).toContain("microphone");
    key(document.body, "W");
    write("Why?");
    send();
    expect(wrote).toHaveBeenCalledTimes(1);
  });

  it("says a problem and offers to try again only where that may work", () => {
    show(barOf({ _tag: "problem", problem: "offline", again: true }));
    act(() => vi.advanceTimersByTime(400));
    press("Try again");
    expect(said).toContainEqual({ _tag: "again" });
    show(barOf({ _tag: "problem", problem: "update", again: false }));
    expect(button("Try again")).toBeUndefined();
  });
});
