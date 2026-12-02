// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment happy-dom
import type { Look } from "@j3-bots/client-runtime";
import { type Appearance, ThemeId, type ThemeLibrary } from "@j3-bots/contracts";
import { act } from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import indexHtml from "../../index.html?raw";
import { createTestRoot } from "../app/testRoot";
import { keepThemeId, showAppearance } from "../preferences/preferences";
import type { ThemesIntents } from "../shell/data";
import { ThemeRuntime, usePickAppearance } from "./ThemeRuntime";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const library: ThemeLibrary = { themes: [], defaultTheme: ThemeId.make("palco") };

const pickAppearance = vi.fn((_: Appearance) =>
  Promise.resolve({ _tag: "done" as const, value: undefined }),
);

const pickTheme = vi.fn((_: ThemeId) =>
  Promise.resolve({ _tag: "done" as const, value: undefined }),
);

const intents: ThemesIntents = {
  save: () => Promise.resolve({ _tag: "failed", failure: { _tag: "unexpected" } }),
  remove: () => Promise.resolve({ _tag: "done", value: undefined }),
  pickTheme,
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

/**
 * The page with the server's `look`, null while the library it comes with is
 * on its way, and the library's own theme for the person, as the server keeps it.
 */
const showing = (
  look: Look | null,
  theme: ThemeId | null = look?.theme ?? null,
  defaultTheme: ThemeId = library.defaultTheme,
) =>
  act(() =>
    root.render(
      <ThemeRuntime
        themes={{
          supported: true,
          library:
            look === null ? null : { ...library, defaultTheme, theme, appearance: look.appearance },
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
  pickTheme.mockClear();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  globalThis.IS_REACT_ACT_ENVIRONMENT = undefined;
  localStorage.clear();
});

describe("the person's look on a page", () => {
  it("shows what the server keeps, and the next page paints in it before the server answers", () => {
    showing({ kept: true, theme: ThemeId.make("grafite"), appearance: "dark" });
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(firstPaint()).toEqual({ dark: true, light: false, theme: "grafite" });
  });

  it("follows a pick another device made", () => {
    showing({ kept: true, theme: ThemeId.make("grafite"), appearance: "dark" });
    showing({ kept: true, theme: ThemeId.make("oceano"), appearance: "light" });
    expect(document.documentElement.classList.contains("light")).toBe(true);
    expect(firstPaint()).toEqual({ dark: false, light: true, theme: "oceano" });
  });

  it("keeps the look the page started in while the server's is on its way", () => {
    showing({ kept: true, theme: ThemeId.make("grafite"), appearance: "dark" });
    act(() => root.unmount());
    root = createTestRoot(container);
    showing(null);
    expect(firstPaint()).toEqual({ dark: true, light: false, theme: "grafite" });
  });

  it("shows a pick at once, and has the server keep it for every device", () => {
    showing({ kept: true, theme: ThemeId.make("palco"), appearance: "light" });
    pickDark();
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(pickAppearance).toHaveBeenCalledWith("dark");
  });

  it("keeps a pick to this browser on a server that keeps no look", () => {
    showing({ kept: false, theme: null, appearance: null });
    pickDark();
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(firstPaint().dark).toBe(true);
  });

  it("has a pick made before the server's library arrives go to the server too", () => {
    showing(null);
    pickDark();
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(pickAppearance).toHaveBeenCalledWith("dark");
  });

  it("forgets this browser's own theme once the server keeps the person's", () => {
    keepThemeId(ThemeId.make("oceano"));
    showing({ kept: true, theme: ThemeId.make("grafite"), appearance: "dark" });
    // The pick the browser kept is read no more: a server that keeps no look shows its default.
    showing({ kept: false, theme: null, appearance: null }, null, ThemeId.make("floresta"));
    expect(firstPaint().theme).toBe("floresta");
  });

  it("keeps this browser's own look until the person picks one, then follows it", () => {
    // What this browser picked before the server kept a look, as 0.22 kept it.
    showAppearance("dark");
    keepThemeId(ThemeId.make("oceano"));
    showing({ kept: true, theme: null, appearance: null });
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(firstPaint()).toEqual({ dark: true, light: false, theme: "oceano" });
    // Nothing of it goes to the server: the first pick, on any device, does.
    expect(pickAppearance).not.toHaveBeenCalled();
    expect(pickTheme).not.toHaveBeenCalled();

    // The person picks on another device: this browser follows.
    showing({ kept: true, theme: ThemeId.make("grafite"), appearance: "light" });
    expect(document.documentElement.classList.contains("light")).toBe(true);
    expect(firstPaint()).toEqual({ dark: false, light: true, theme: "grafite" });
  });
});
