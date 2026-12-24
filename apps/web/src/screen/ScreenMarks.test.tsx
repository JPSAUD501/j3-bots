// @vitest-environment happy-dom
// SPDX-License-Identifier: AGPL-3.0-or-later
import { BotId } from "@j3-bots/contracts";
import type { ScreenBot, ScreenMark, ScreenNotes } from "@j3-bots/desktop-bridge/screen";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { createTestRoot } from "../app/testRoot";
import { ScreenMarks } from "./ScreenMarks";

vi.mock("../preferences/preferences", () => ({
  usePreferences: () => ({ appearance: "system", language: "en", theme: "light" }),
}));

let container: HTMLElement;
let root: ReturnType<typeof createTestRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(120);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(48);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1000);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(700);
  // Every note's words take one line of this width.
  vi.spyOn(Range.prototype, "getClientRects").mockImplementation(() =>
    Object.assign([new DOMRect(0, 0, 85, 24)], { item: () => null }),
  );
  container = document.body.appendChild(document.createElement("div"));
  root = createTestRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const bot: ScreenBot = {
  id: BotId.make("scout"),
  name: "Scout",
  avatar: { shape: "dome", color: "tangerine" },
};
const onNotes = vi.fn<(notes: ScreenNotes) => void>();
const show = (marks: ReadonlyArray<ScreenMark>) =>
  act(() =>
    root.render(
      <ScreenMarks
        bot={bot}
        marks={marks}
        drawing={[]}
        cursor={null}
        bar={null}
        reading={null}
        onNotes={onNotes}
      />,
    ),
  );
/** Where the note that says `text` shows. */
const note = (text: string) => {
  const found = [...container.querySelectorAll<HTMLElement>("[data-word]")]
    .map((word) => word.parentElement)
    .find((one) => one?.textContent === text);
  if (!found) throw new Error(`No note says "${text}".`);
  return { left: parseFloat(found.style.left), top: parseFloat(found.style.top) };
};

it("shows what it says of the whole screen, where no place around it is free", () => {
  const text = "This is the whole window";
  const part = { from: { x: 0, y: 0 }, to: { x: 1000, y: 700 } };
  show([{ id: 1, part, text }]);
  const { left, top } = note(text);
  expect(Math.min(left, top)).toBeGreaterThanOrEqual(0);
  expect(left + 120).toBeLessThanOrEqual(1000);
  expect(top + 48).toBeLessThanOrEqual(700);
});

it("leaves a note where it is as others come", () => {
  const part = { from: { x: 300, y: 300 }, to: { x: 400, y: 330 } };
  const first: ScreenMark = { id: 1, part, text: "The first" };
  show([first]);
  const { left, top } = note("The first");
  // Something right where the first note is.
  const under = { from: { x: left, y: top }, to: { x: left + 80, y: top + 30 } };
  show([first, { id: 2, part: under, text: "The second" }]);
  expect(note("The second")).not.toEqual({ left, top });
  expect(note("The first")).toEqual({ left, top });
});

it("reads each note out once, and tells the app where it is once", () => {
  const part = { from: { x: 300, y: 300 }, to: { x: 400, y: 330 } };
  const other = { from: { x: 600, y: 500 }, to: { x: 700, y: 530 } };
  const first: ScreenMark = { id: 1, part, text: "The first" };
  const second: ScreenMark = { id: 2, part: other, text: "The second" };
  const read = () => container.querySelector("[role=status]")?.textContent;
  show([first]);
  show([first, second]);
  expect(read()).toBe("The second");
  onNotes.mockClear();
  show([first, second]);
  expect(onNotes).not.toHaveBeenCalled();
  show([first]);
  expect(read()).toBe("The second");
  expect(onNotes.mock.lastCall?.[0]).toMatchObject([{ id: 1 }]);
});
