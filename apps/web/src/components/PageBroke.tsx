// SPDX-License-Identifier: AGPL-3.0-or-later
import { type ErrorComponentProps, Navigate, SearchParamError } from "@tanstack/react-router";
import { useEffect } from "react";
import { windowOf } from "../app/windows";
import { drawOnce, reloadOnce, tryAgain } from "../lib/startAgain";
import { Broke, WindowBroke } from "./Broke";

const reload = () => window.location.reload();

/** As long as a page whose process ends again waits to come back (the desktop app's crash/again.ts). */
const LATER_MS = 10 * 60_000;

/**
 * Quick access, loaded again rather than drawn again: the app puts the window
 * away as its page goes, and the next opening finds it whole. Drawn again,
 * the page would not know it is open, and would lie unseen over the person's
 * other apps. Broken again at once, it is not opened, so nobody can press or
 * leave it: it tries again later.
 */
const reloadWhenLeft = () => {
  // With no one in it, no one would press the button.
  if (!document.hasFocus() && reloadOnce()) return undefined;
  const onKey = ({ key }: KeyboardEvent) => {
    if (key === "Escape") reload();
  };
  window.addEventListener("keydown", onKey);
  // Left for another window, as the main one the shortcut shows meanwhile.
  // Once: the window loses the focus again as the page goes.
  window.addEventListener("blur", reload, { once: true });
  const later = setTimeout(reload, LATER_MS);
  return () => {
    clearTimeout(later);
    window.removeEventListener("keydown", onKey);
    window.removeEventListener("blur", reload);
  };
};

/** A whole page that broke, in any window. */
export function PageBroke({ error, reset }: ErrorComponentProps) {
  "use no memo"; // As `Broke`.
  const page = windowOf(window.location.pathname);
  // Laid over the person's screen, too small for words or letting every click
  // through: it draws itself afresh, once, and is empty if that breaks too.
  const silent = page === "screen-bar" || page === "screen-marks";
  useEffect(() => {
    if (silent) drawOnce(reset);
  }, [silent, reset]);
  useEffect(() => (page === "quick" ? reloadWhenLeft() : undefined), [page]);
  if (silent) return null;
  // An address whose search says nothing the app knows, as an old link's: the app opens at its start.
  if (page === "app" && error instanceof SearchParamError) return <Navigate to="/" replace />;
  const again = page === "quick" ? reload : () => tryAgain(reset, page === "app" ? "/" : null);
  return page === "record" ? (
    <div className="flex h-full bg-background">
      <Broke again={again} room="line" />
    </div>
  ) : (
    <WindowBroke again={again} />
  );
}
