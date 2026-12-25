// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment happy-dom
import { ServerOrigin, type TailscaleStatus, type TailscaleTurned } from "@j3-bots/contracts";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createTestRoot } from "../app/testRoot";
import type { TailscaleIntents } from "../shell/data";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { TailscaleReach, useTailscale } from "./TailscaleReach";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const ORIGIN = ServerOrigin.make("https://pc.example-tailnet.ts.net");
const COMMAND = "sudo tailscale serve --bg --https=443 http://127.0.0.1:3737";

const off: TailscaleStatus = {
  system: "linux",
  state: { _tag: "off", origin: ORIGIN, machine: "pc" },
};
const on: TailscaleStatus = {
  system: "linux",
  state: { _tag: "on", origin: ORIGIN, account: null, public: false },
};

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

/** The card, reading Tailscale through `intents`. */
function Card({ intents }: { readonly intents: TailscaleIntents }) {
  return (
    <TailscaleReach
      tailscale={intents}
      reading={useTailscale(intents.status, true)}
      here={false}
      connected
      onStartPairing={() => new Promise(() => {})}
    />
  );
}

const show = async (intents: TailscaleIntents) => {
  await act(async () => root.render(<Card intents={intents} />));
};

const button = (name: string) => {
  const found = [...container.querySelectorAll("button")].find((b) => b.textContent === name);
  if (found === undefined) throw new Error(`No ${name} button`);
  return found;
};

describe("turning Tailscale on where an administrator runs the command", () => {
  it("shows the command, then the address once Tailscale serves the route", async () => {
    let current = off;
    const turned: TailscaleTurned = { _tag: "run-yourself", command: COMMAND, status: off };
    await show({
      status: () => Promise.resolve(current),
      turnOn: () => Promise.resolve(turned),
      turnOff: () => Promise.reject(new Error("not asked")),
    });

    await act(async () => button("Connect with Tailscale").click());
    expect(container.textContent).toContain(COMMAND);
    expect(container.textContent).toContain("Waiting for Tailscale…");

    // The operator ran it; the card reads Tailscale again when they come back to the window.
    current = on;
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });

    expect(container.textContent).not.toContain(COMMAND);
    expect(container.textContent).toContain(`On at ${ORIGIN}`);
  });

  it("keeps the command up while Funnel still makes the address public", async () => {
    const published: TailscaleStatus = {
      system: "linux",
      state: { _tag: "on", origin: ORIGIN, account: null, public: true },
    };
    let current = published;
    const turned: TailscaleTurned = { _tag: "run-yourself", command: COMMAND, status: published };
    await show({
      status: () => Promise.resolve(current),
      turnOn: () => Promise.resolve(turned),
      turnOff: () => Promise.reject(new Error("not asked")),
    });

    await act(async () => button("Make it private").click());
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(container.textContent).toContain(COMMAND);

    current = on;
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(container.textContent).not.toContain(COMMAND);
    expect(container.textContent).toContain(`On at ${ORIGIN}`);
  });
});
