// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment happy-dom
import { Boundary } from "@j3-bots/client-runtime/react/boundary";
import { act, useEffect, useState } from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { createTestRoot } from "../app/testRoot";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

let root: Root;
let container: HTMLElement;

beforeEach(() => {
  vi.useFakeTimers();
  // React says on the console what the boundary caught.
  vi.spyOn(console, "error").mockReturnValue();
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  root = createTestRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  vi.restoreAllMocks();
  vi.useRealTimers();
});

let breaks: boolean;

/** Draws that it waits, then breaks once what it waited for arrives. */
function Loads() {
  const [arrived, setArrived] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setArrived(true), 1_000);
    return () => clearTimeout(timer);
  }, []);
  if (arrived && breaks) throw new Error("what arrived cannot be drawn");
  return arrived ? "drawn" : "loading";
}

const passes = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const pressAgain = () => act(() => container.querySelector("button")?.click());

it("knows a part that breaks again once it has loaded from one that breaks long after it was drawn", () => {
  breaks = true;
  const draw = () =>
    act(() =>
      root.render(
        <Boundary
          renderBroke={(again, tried) => (
            <button onClick={again}>{tried ? "broke again" : "broke"}</button>
          )}
        >
          <Loads />
        </Boundary>,
      ),
    );
  draw();
  passes(1_000);
  expect(container.textContent).toBe("broke");

  pressAgain();
  expect(container.textContent).toBe("loading");
  passes(1_000);
  expect(container.textContent).toBe("broke again");
  // However long the person leaves it so.
  passes(120_000);
  expect(container.textContent).toBe("broke again");

  breaks = false;
  pressAgain();
  passes(60_000);
  expect(container.textContent).toBe("drawn");
  breaks = true;
  draw();
  expect(container.textContent).toBe("broke");
});
