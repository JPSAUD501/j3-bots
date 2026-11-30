// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import type { Root } from "react-dom/client";
import { createTestRoot } from "../app/testRoot";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { ConnectFromLink } from "./ConnectFromLink";

// The first screen's stage animates its bots, which happy-dom cannot run;
// what it says is all these tests read.
vi.mock("../onboarding/parts", async (actual) => ({
  ...(await actual<typeof import("../onboarding/parts")>()),
  FirstScreen: ({ children }: { readonly children: ReactNode }) => <div>{children}</div>,
}));

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const ADDRESS = "http://192.0.2.10:3737";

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

/** The screen, recording each name it connects under and each time it is left. */
const show = async (confirmed: boolean, answer: string | null = null) => {
  const connected: Array<string> = [];
  const left: Array<true> = [];
  await act(async () =>
    root.render(
      <ConnectFromLink
        address={ADDRESS}
        defaultName="Desk"
        confirmed={confirmed}
        onConnect={async (name) => {
          connected.push(name);
          return answer;
        }}
        onCancel={() => left.push(true)}
      />,
    ),
  );
  return { connected, left };
};

const button = (name: string) => {
  const found = [...container.querySelectorAll("button")].find((b) => b.textContent === name);
  if (found === undefined) throw new Error(`No ${name} button`);
  return found;
};

const press = (name: string) => act(async () => button(name).click());

describe("a pairing link's question", () => {
  it("shows the server and connects nothing until Connect is pressed", async () => {
    const { connected } = await show(false);
    expect(container.textContent).toContain(ADDRESS);
    expect(connected).toEqual([]);
    await press("Connect");
    expect(connected).toEqual(["Desk"]);
  });

  it("connects under the name the operator gives", async () => {
    const { connected } = await show(false);
    const field = container.querySelector("input");
    if (field === null) throw new Error("No name field");
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      set?.call(field, "  Laptop  ");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await press("Connect");
    expect(connected).toEqual(["Laptop"]);
  });

  it("leaves without connecting at Not now", async () => {
    const { connected, left } = await show(false);
    await press("Not now");
    expect(left).toEqual([true]);
    expect(connected).toEqual([]);
  });

  it("says what went wrong and asks again", async () => {
    await show(false, "That code has expired.");
    await press("Connect");
    expect(container.querySelector("[role=alert]")?.textContent).toBe("That code has expired.");
    expect(button("Connect").getAttribute("aria-disabled")).toBe("false");
  });

  it("goes on once, under the name given, when the operator already said yes", async () => {
    const { connected } = await show(true);
    expect(connected).toEqual(["Desk"]);
    await act(async () => {});
    expect(connected).toEqual(["Desk"]);
  });
});
