// SPDX-License-Identifier: AGPL-3.0-or-later
import { SCREEN_BAR, type ScreenSpot } from "@j3-bots/desktop-bridge/screen";
import { useLayoutEffect } from "react";
import type { Own } from "./eyes";

/** Makes the page see-through around what it draws (`html[data-screen]` in index.css). */
export function useSeeThroughPage(): void {
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset["screen"] = "";
    return () => {
      delete root.dataset["screen"];
    };
  }, []);
}

/** What this page's window covers of the screen it is on, from the corner of it that the window is at. */
export const ownOnScreen = (window: ScreenSpot | null): ReturnType<Own> => {
  if (window === null) return null;
  const parts = [...document.querySelectorAll("[data-own]")]
    .map((part) => part.getBoundingClientRect())
    .filter(({ width, height }) => width > 0 && height > 0);
  if (parts.length === 0) return null;
  // Its shadow too.
  const { side } = SCREEN_BAR;
  const x = window.x + Math.min(...parts.map(({ left }) => left)) - side;
  const y = window.y + Math.min(...parts.map(({ top }) => top)) - side;
  const right = window.x + Math.max(...parts.map((part) => part.right)) + side;
  const bottom = window.y + Math.max(...parts.map((part) => part.bottom)) + side;
  const { width, height } = globalThis.screen;
  return {
    x: x / width,
    y: y / height,
    width: (right - x) / width,
    height: (bottom - y) / height,
  };
};
