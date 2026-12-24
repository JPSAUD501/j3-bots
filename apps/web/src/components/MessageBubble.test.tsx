// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment happy-dom
import { BotId } from "@j3-bots/contracts";
import { message } from "@j3-bots/client-runtime/testing";
import { act } from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createTestRoot } from "../app/testRoot";
import { MessageBubble } from "./MessageBubble";

// The stored preferences follow the system's theme, which a page reads off `window` as it loads.
vi.mock("../preferences/preferences", () => ({
  usePreferences: () => ({ appearance: "system", language: "en", theme: "light" }),
}));

const scout = { _tag: "bot", botId: BotId.make("scout") } as const;

let root: Root;
let container: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.body.appendChild(document.createElement("div"));
  root = createTestRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const button = (name: string) =>
  [...container.querySelectorAll("button")].find((one) => one.textContent === name);

describe("a bot's offer to do something on the screen", () => {
  const offer = message("2026-12-20T10:00:00Z", scout, "I can do it with you.", {
    offer: { kind: "use-screen", goal: "Export the hours" },
  });
  const show = (openScreen: Parameters<typeof MessageBubble>[0]["openScreen"]) =>
    act(() =>
      root.render(
        <MessageBubble
          message={offer}
          position="single"
          onOpenAttachment={() => {}}
          onRetry={() => {}}
          {...(openScreen !== undefined && { openScreen })}
        />,
      ),
    );

  it("opens that bot with what it offered, where there is a screen to open it on", () => {
    const open = vi.fn(() => Promise.resolve(true));
    show({ _tag: "here", open });
    act(() => button("Get a helping hand")?.click());
    expect(open).toHaveBeenCalledExactlyOnceWith("scout", {
      text: "Export the hours",
      offer: offer.id,
    });
  });

  it("says where to do it elsewhere, with nothing to press", () => {
    show({ _tag: "elsewhere" });
    expect(container.querySelector("button")).toBeNull();
    expect(container.textContent).toContain("open the J3 Bots app on your computer");
  });
});
