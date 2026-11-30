// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment happy-dom
import type { TelegramStatus } from "@j3-bots/contracts";
import { act, useState } from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createTestRoot } from "../../app/testRoot";
import { sampleTelegramIntents } from "../../gallery/sampleTelegram";
import { TelegramSettings } from "./TelegramSettings";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

vi.mock("../../lib/motion", () => ({ reducedMotion: () => true, play: () => null }));

const NOT_SET_UP: TelegramStatus = {
  hub: null,
  account: null,
  bots: [],
  creating: null,
  miniApps: false,
};

/** Settings → Telegram over the gallery's Telegram, whose status each action changes at once. */
function Harness() {
  const [status, setStatus] = useState(NOT_SET_UP);
  const [intents] = useState(() => {
    let current = NOT_SET_UP;
    return sampleTelegramIntents(
      () => current,
      (change) => {
        current = change(current);
        setStatus(current);
      },
    );
  });
  return <TelegramSettings status={status} intents={intents} />;
}

let root: Root;
let container: HTMLElement;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createTestRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  globalThis.IS_REACT_ACT_ENVIRONMENT = undefined;
});

/** The step open now. */
const openStep = () => {
  const step = container.querySelector<HTMLElement>("[aria-current='step']");
  if (step === null) throw new Error("No step is open.");
  return step;
};

const button = (name: string) => {
  const found = [...container.querySelectorAll("button")].find((each) => each.textContent === name);
  if (found === undefined) throw new Error(`No ${name} button`);
  return found;
};

/** Pastes `value` into the token field and saves it, as a person would. */
const paste = async (value: string) => {
  const input = container.querySelector<HTMLInputElement>("input[type='password']");
  if (input === null) throw new Error("No token field");
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    input.form?.requestSubmit();
  });
};

describe("setting Telegram up", () => {
  it("shows one step at a time, from making the hub in BotFather to pasting its token", () => {
    act(() => root.render(<Harness />));
    expect(openStep().textContent).toContain("Create your hub");
    expect(openStep().querySelector("a[href='https://t.me/BotFather']")).not.toBeNull();
    expect(openStep().textContent).toMatch(/j3_[a-z0-9]{6}_bot/);
    expect(container.querySelector("input[type='password']")).toBeNull();

    act(() => button("I have the token").click());
    expect(openStep().textContent).toContain("Paste its token");
    expect(container.querySelector("a[href='https://t.me/BotFather']")).toBeNull();

    act(() => button("Back").click());
    expect(openStep().textContent).toContain("Create your hub");
  });

  it("folds the hub's steps once its token is saved, and opens the account's link with its QR code", async () => {
    act(() => root.render(<Harness />));
    act(() => button("I have the token").click());
    await paste(`123456789:${"A".repeat(35)}`);

    expect(openStep().textContent).toContain("Link your account");
    const link = "https://t.me/my_j3_hub_bot?start=sample";
    expect(openStep().querySelector(`a[href='${link}']`)).not.toBeNull();
    expect(openStep().querySelector("svg[role='img']")?.getAttribute("aria-label")).toBe(
      "The link, as a QR code for your phone",
    );
    expect(container.textContent).toContain("@my_j3_hub_bot");
    expect(container.querySelector("input[type='password']")).toBeNull();
  });
});
