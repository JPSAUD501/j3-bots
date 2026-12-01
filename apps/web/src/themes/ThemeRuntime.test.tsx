// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment happy-dom
import type { Look } from "@j3-bots/client-runtime";
import { type Appearance, ThemeId, type ThemeLibrary } from "@j3-bots/contracts";
import { act } from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import indexHtml from "../../index.html?raw";
import { createTestRoot } from "../app/testRoot";
import type { ThemesIntents } from "../shell/data";
import { ThemeRuntime, usePickAppearance } from "./ThemeRuntime";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const library: ThemeLibrary = { themes: [], defaultTheme: ThemeId.make("palco") };

const pickAppearance = vi.fn((_: Appearance) =>
  Promise.resolve({ _tag: "done" as const, value: undefined }),
);

const intents: ThemesIntents = {
  save: () => Promise.resolve({ _tag: "failed", failure: { _tag: "unexpected" } }),
  remove: () => Promise.resolve({ _tag: "done", value: undefined }),
  pickTheme: () => Promise.resolve({ _tag: "done", value: undefined }),
  pickAppearance,
  background: () => Promise.resolve({ _tag: "failed", reason: "not-found" }),
};

/** index.html's script, which sets the look before the first paint, from what the last page kept. */
const firstPaint = () => {
  const script = /<script>([\s\S]*?)<\/script>/.exec(indexHtml)?.[1];
  if (script === undefined) throw new Error("index.html sets no look before its first paint");
  const root = document.documentElement;
  root.className = "";
  delete root.dataset.theme;
  for (const style of document.head.querySelectorAll("style")) style.remove();
  new Function(script)();
  return {
    dark: root.classList.contains("dark"),
    light: root.classList.contains("light"),
    theme: root.dataset.theme ?? null,
  };
};

let root: Root;
let container: HTMLElement;
/** Dark, as the person picks it in Settings. */
function Picker() {
  const pick = usePickAppearance();
  return (
    <button type="button" onClick={() => pick("dark")}>
      Dark
    </button>
  );
}

const pickDark = () => act(() => container.querySelector("button")?.click());

/** The page with the server's `look`, null while the library it comes with is on its way. */
const showing = (look: Look | null) =>
  act(() =>
    root.render(
      <ThemeRuntime
        themes={{
          supported: true,
          library: look === null ? null : library,
          known: look !== null,
          look,
        }}
        intents={intents}
      >
        <Picker />
      </ThemeRuntime>,
    ),
  );

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createTestRoot(container);
  pickAppearance.mockClear();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  globalThis.IS_REACT_ACT_ENVIRONMENT = undefined;
  localStorage.clear();
});

describe("the person's look on a page", () => {
  it("shows what the server keeps, and the next page paints in it before the server answers", () => {
    showing({ theme: ThemeId.make("grafite"), appearance: "dark" });
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(firstPaint()).toEqual({ dark: true, light: false, theme: "grafite" });
  });

  it("follows a pick another device made", () => {
    showing({ theme: ThemeId.make("grafite"), appearance: "dark" });
    showing({ theme: ThemeId.make("oceano"), appearance: "light" });
    expect(document.documentElement.classList.contains("light")).toBe(true);
    expect(firstPaint()).toEqual({ dark: false, light: true, theme: "oceano" });
  });

  it("keeps the look the page started in while the server's is on its way", () => {
    showing({ theme: ThemeId.make("grafite"), appearance: "dark" });
    act(() => root.unmount());
    root = createTestRoot(container);
    showing(null);
    expect(firstPaint()).toEqual({ dark: true, light: false, theme: "grafite" });
  });

  it("shows a pick at once, and has the server keep it for every device", () => {
    showing({ theme: ThemeId.make("palco"), appearance: "light" });
    pickDark();
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(pickAppearance).toHaveBeenCalledWith("dark");
  });

  it("keeps a pick to this browser on a server that keeps no appearance", () => {
    showing({ theme: ThemeId.make("palco"), appearance: null });
    pickDark();
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(firstPaint().dark).toBe(true);
    expect(pickAppearance).not.toHaveBeenCalled();
  });
});
