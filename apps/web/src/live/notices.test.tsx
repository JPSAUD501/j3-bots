// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment happy-dom
import { motion } from "@j3-bots/design-tokens";
import { act } from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { createTestRoot } from "../app/testRoot";
import { Notices, useSay } from "./notices";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  container = document.createElement("div");
  document.body.append(container);
  root = createTestRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

function Saying({ text }: { text: string }) {
  const say = useSay();
  return <button onClick={() => say(text)}>{text}</button>;
}

it("shows a notice said while the last one is leaving", () => {
  act(() =>
    root.render(
      <Notices>
        <Saying text="First" />
        <Saying text="Second" />
      </Notices>,
    ),
  );
  const press = (index: number) => act(() => container.querySelectorAll("button")[index]?.click());
  const shown = () =>
    [...container.querySelectorAll("[role=status] p")].map((notice) => ({
      text: notice.textContent,
      leaving: notice.hasAttribute("data-leaving"),
    }));

  press(0);
  act(() => vi.advanceTimersByTime(6000));
  expect(shown()).toEqual([{ text: "First", leaving: true }]);

  press(1);
  act(() => vi.advanceTimersByTime(motion.state));
  expect(shown()).toEqual([{ text: "Second", leaving: false }]);
});
