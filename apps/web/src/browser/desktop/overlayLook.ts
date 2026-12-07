// SPDX-License-Identifier: AGPL-3.0-or-later
import type { DesktopBrowserCommand, OverlayLook } from "@j3-bots/desktop-bridge";
import { useEffect, useEffectEvent } from "react";

// What the app draws over a tab, where nothing of the window's page reaches
// (the list under a field, a link's address at the foot of the page), is
// drawn by the main process in the look of the app's own menus, as this page
// reads it from its theme.

/** The app's menus' colors and type now. */
export const lookNow = (): OverlayLook => {
  const root = getComputedStyle(document.documentElement);
  const token = (name: string, fallback: string) => {
    const value = root.getPropertyValue(name).trim();
    return value === "" ? fallback : value;
  };
  return {
    background: token("--surface", "Canvas"),
    foreground: token("--foreground", "CanvasText"),
    muted: token("--muted-foreground", "GrayText"),
    highlight: token("--muted", "Highlight"),
    highlightForeground: token("--foreground", "HighlightText"),
    border: token("--border", "GrayText"),
    font: getComputedStyle(document.body).fontFamily || "system-ui",
    radius: "8px",
  };
};

/**
 * Tells the app the menus' look as the window starts, and again each time the
 * appearance or the theme changes it: they change the root's classes and the
 * theme's sheets in the head.
 */
export function useOverlayLook(command: (command: DesktopBrowserCommand) => void) {
  const tell = useEffectEvent((look: OverlayLook) => command({ _tag: "overlayLook", look }));
  useEffect(() => {
    let told = "";
    let frame: number | null = null;
    const check = () => {
      frame = null;
      const look = lookNow();
      const said = JSON.stringify(look);
      if (said === told) return;
      told = said;
      tell(look);
    };
    const soon = () => {
      if (frame === null) frame = requestAnimationFrame(check);
    };
    check();
    const changed = new MutationObserver(soon);
    changed.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "data-theme", "style"],
    });
    changed.observe(document.head, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["media"],
    });
    return () => {
      changed.disconnect();
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, []);
}
