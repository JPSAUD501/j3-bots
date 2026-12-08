// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment happy-dom
import type { DesktopBrowserCommand } from "@j3-bots/desktop-bridge";
import { act } from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { createTestRoot } from "../../app/testRoot";
import { DownloadsButton } from "./DownloadsButton";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createTestRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

/** The button with a download not yet seen, its bubble `open`, opened by itself when `alone`. */
function render(open: boolean, alone: boolean) {
  const command = vi.fn<(command: DesktopBrowserCommand) => void>();
  act(() =>
    root.render(
      <DownloadsButton
        downloads={[]}
        unseen
        command={command}
        open={open}
        alone={alone}
        onOpen={() => {}}
        onAll={() => {}}
      />,
    ),
  );
}

const button = () => document.querySelector<HTMLElement>('button[aria-label="Downloads"]');

/** Lets the bubble finish closing, and anything it does once it has. */
const settle = () => act(() => new Promise((done) => setTimeout(done, 50)));

it("leaves the keys where they are when the bubble that opened by itself closes on its own", async () => {
  render(true, true);
  await settle();
  // The person's keys are in the page, not in this window's interface.
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  expect(document.activeElement).toBe(document.body);
  render(false, false);
  await settle();
  expect(document.activeElement).not.toBe(button());
});

it("gives the keys back to the button when they were in the bubble as it closed", async () => {
  render(true, false);
  await settle();
  expect(document.querySelector('[role="dialog"]')?.contains(document.activeElement)).toBe(true);
  render(false, false);
  await settle();
  expect(document.activeElement).toBe(button());
});
