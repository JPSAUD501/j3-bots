// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment happy-dom
import { ThemeId } from "@j3-bots/contracts";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { keepThemeId, showAppearance } from "./preferences";

const ocean = {
  id: "oceano",
  colors: ":root[data-theme] { --background: #0b1d2a; }",
  css: "",
  window: {
    light: { background: "#f2fafb", surface: "#ffffff" },
    dark: { background: "#0b1d2a", surface: "#12293a" },
  },
};

describe("what this browser keeps of the person's look", () => {
  beforeEach(() => localStorage.clear());

  it("keeps a theme this browser picked by its id, a theme named System included", () => {
    keepThemeId(ThemeId.make("system"));
    expect(localStorage.getItem("j3:theme")).toBe("system");
  });

  it("keeps light or dark for the next first paint, and nothing for the system's", () => {
    showAppearance("dark");
    expect(localStorage.getItem("j3:appearance")).toBe("dark");
    showAppearance("system");
    expect(localStorage.getItem("j3:appearance")).toBeNull();
  });

  it("shows the look another page kept after this one painted and before it listened", async () => {
    // index.html painted the stock theme in light...
    const root = document.documentElement;
    root.className = "light";
    delete root.dataset.theme;
    // ...then the main window kept Ocean in dark, before this page's script was there to hear it.
    localStorage.setItem("j3:appearance", "dark");
    localStorage.setItem("j3:theme-look", JSON.stringify(ocean));
    vi.resetModules();
    await import("./preferences");
    expect(root.classList.contains("dark")).toBe(true);
    expect(root.classList.contains("light")).toBe(false);
    expect(root.dataset.theme).toBe("oceano");
  });
});
