// SPDX-License-Identifier: AGPL-3.0-or-later

// The looks the browser's bar shares among its buttons and their popups. They
// move as Chrome's do (decision 0172): a button's hover fades in and out and a
// press darkens it, with nothing scaling (`ink`), and a menu, a list or a
// bubble is there at once as it opens and gone at once as it closes.

/** The page runs on a Mac, where ⌘ takes Ctrl's place. */
export const onMac = /Macintosh|Mac OS X/.test(navigator.userAgent);

/** The page runs on Windows, whose restored windows resize from a band at their top. */
export const onWindows = /Windows/.test(navigator.userAgent);

/** A round button of the bar. */
export const control =
  "ink inline-flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-accent disabled:pointer-events-none disabled:opacity-40";

/** What opens from the bar: a menu, a list, the suggestions, a bubble. */
export const popup =
  "rounded-lg border border-border bg-surface p-1.5 text-sm text-foreground shadow-overlay outline-none";

/** A shortcut, as the system writes it. */
export const keys = (mac: boolean, ...parts: ReadonlyArray<string>) =>
  parts.map((part) => (part === "Ctrl" && mac ? "⌘" : part)).join(mac ? "" : "+");
