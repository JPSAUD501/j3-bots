// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment happy-dom
import { Cell } from "@j3-bots/client-runtime";
import { useReadable } from "@j3-bots/client-runtime/react";
import { useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { startOf, WhenStarted } from "./started";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  // React schedules this test's work as it does a page's: no `act` to flush it.
  globalThis.IS_REACT_ACT_ENVIRONMENT = false;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  root.unmount();
  container.remove();
});

/** As many rows as a roster draws, each slow enough that React would draw them in slices. */
const ROWS = 40;
const ROW_WORK = 1_000_000;

function Row({ roster, index }: { readonly roster: Cell<string>; readonly index: number }) {
  const shown = useReadable(roster);
  let drawn = 0;
  for (let step = 0; step < ROW_WORK; step++) drawn += Math.sqrt(step + index);
  return <p data-drawn={drawn}>{shown}</p>;
}

/** A shell that notes the roster each time it shows on screen. */
function Shell({
  roster,
  shown,
}: {
  readonly roster: Cell<string>;
  readonly shown: Array<string>;
}) {
  const now = useReadable(roster);
  useLayoutEffect(() => {
    shown.push(now);
  }, [now, shown]);
  return Array.from({ length: ROWS }, (_, index) => (
    <Row key={index} roster={roster} index={index} />
  ));
}

it("shows the first screen once it is ready, though what it reads changes while it is drawn", async () => {
  const roster = new Cell("the device's copy");
  const shown: Array<string> = [];
  const { promise, resolve } = Promise.withResolvers<null>();
  root.render(
    <WhenStarted start={startOf(promise)} starting={<p>starting</p>}>
      {() => <Shell roster={roster} shown={shown} />}
    </WhenStarted>,
  );
  await vi.waitFor(() => expect(container.textContent).toBe("starting"));

  // The client is ready with the device's copy, and the server's roster
  // arrives as soon as the page has a moment.
  resolve(null);
  setTimeout(() => roster.set("the server's roster"), 0);

  await vi.waitFor(() => expect(shown).toContain("the server's roster"));
  expect(shown).toEqual(["the device's copy", "the server's roster"]);
});
