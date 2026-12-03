// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment happy-dom
import { act } from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createTestRoot } from "../app/testRoot";
import { EarlierEntries } from "./EarlierEntries";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

/** An observer the test reports to, as the browser would once it has laid the page out. */
class TestObserver {
  static placed: TestObserver[] = [];
  readonly #report: (changes: ReadonlyArray<{ readonly isIntersecting: boolean }>) => void;
  constructor(report: (changes: ReadonlyArray<{ readonly isIntersecting: boolean }>) => void) {
    this.#report = report;
  }
  observe() {
    TestObserver.placed.push(this);
  }
  disconnect() {}
  near(isIntersecting: boolean) {
    act(() => this.#report([{ isIntersecting }]));
  }
}

const latest = () => {
  const observer = TestObserver.placed.at(-1);
  if (observer === undefined) throw new Error("No mark is watched.");
  return observer;
};

let root: Root;
let scroller: HTMLDivElement;
const show = vi.fn();

/** A timeline `screens` screens tall, its earlier entries `loading` or not. */
function render(screens: number, loading = false, edge = "e70") {
  Object.defineProperty(scroller, "clientHeight", { configurable: true, value: 800 });
  Object.defineProperty(scroller, "scrollHeight", { configurable: true, value: 800 * screens });
  act(() => root.render(<EarlierEntries scroller={scroller} earlier={{ edge, loading, show }} />));
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("IntersectionObserver", TestObserver);
  TestObserver.placed = [];
  show.mockClear();
  scroller = document.createElement("div");
  root = createTestRoot(scroller);
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

describe("what shows earlier entries by itself", () => {
  it("waits for the operator to read up to it, rather than showing more each time more is drawn", () => {
    render(6);
    latest().near(true);
    expect(show).not.toHaveBeenCalled();
    latest().near(false);
    latest().near(true);
    latest().near(true);
    expect(show).toHaveBeenCalledTimes(1);
  });

  it("shows more as the operator scrolls within reach of it", () => {
    render(6);
    latest().near(true);
    act(() => scroller.dispatchEvent(new Event("scroll")));
    expect(show).toHaveBeenCalledTimes(1);
  });

  it("shows more at once while what is drawn is short of two screens", () => {
    render(1.5);
    latest().near(true);
    expect(show).toHaveBeenCalledTimes(1);
  });

  it("shows the first of the older entries that arrive while the operator waits within reach", () => {
    render(6, true);
    latest().near(true);
    expect(show).not.toHaveBeenCalled();
    render(6, false);
    latest().near(true);
    expect(show).toHaveBeenCalledTimes(1);
  });
});
