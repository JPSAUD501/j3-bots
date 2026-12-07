// SPDX-License-Identifier: AGPL-3.0-or-later
import type { KeyboardEvent } from "react";

// The browser window's panes the keys move between, as Chrome's: the
// toolbar, the bookmarks bar and the page. F6 and Shift+F6 (⌥⌘↓ and ⌥⌘↑ on a
// Mac) go round them, to the address in the toolbar; Alt+Shift+T and
// Alt+Shift+B take the keys to the first control of the toolbar or the
// bookmarks bar. Within a bar the arrow keys, Home and End move between its
// controls, and Escape gives the page the keys again.

/** A bar of the window's, as its element names itself (`data-browser-pane`). */
export type BrowserBar = "toolbar" | "bookmarks";

const barElement = (bar: BrowserBar) =>
  document.querySelector<HTMLElement>(`[data-browser-pane="${bar}"]`);

/** The controls of `bar` the keys can reach now, in order. */
const controlsOf = (bar: HTMLElement) =>
  [...bar.querySelectorAll<HTMLElement>("button, a[href], input, [tabindex]")].filter(
    (control) =>
      control.tabIndex >= 0 &&
      !control.matches(":disabled") &&
      control.closest("[inert]") === null &&
      control.getClientRects().length > 0,
  );

/** The bar the keys are in now, if they are in one. */
export const barWithKeys = (): BrowserBar | null => {
  const bar = document.activeElement?.closest<HTMLElement>("[data-browser-pane]");
  const name = bar?.dataset["browserPane"];
  return name === "toolbar" || name === "bookmarks" ? name : null;
};

/** Gives the first control of `bar` the keys; false when it shows none. */
export const focusBar = (bar: BrowserBar): boolean => {
  const element = barElement(bar);
  const first = element === null ? undefined : controlsOf(element)[0];
  first?.focus();
  return first !== undefined;
};

/** Whether `bar` shows, with a control to take the keys. */
export const barShows = (bar: BrowserBar): boolean => {
  const element = barElement(bar);
  return element !== null && controlsOf(element).length > 0;
};

/**
 * The keys within a bar: the arrows, Home and End move between its controls,
 * but in a field, whose arrows are its own; Escape leaves the bar for the
 * page (`onLeave`), unless what has the keys took it first.
 */
export const barKeyDown = (event: KeyboardEvent<HTMLElement>, onLeave: () => void) => {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
  // A menu a bar's button opened lies outside it, though its keys pass through it here.
  const target = event.target;
  if (!(target instanceof HTMLElement) || !event.currentTarget.contains(target)) return;
  if (event.key === "Escape") {
    event.preventDefault();
    onLeave();
    return;
  }
  if (target.closest("input, textarea") !== null) return;
  const controls = controlsOf(event.currentTarget);
  const at = controls.indexOf(target);
  if (at < 0) return;
  const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
  const forward = rtl ? "ArrowLeft" : "ArrowRight";
  const back = rtl ? "ArrowRight" : "ArrowLeft";
  const to =
    event.key === forward
      ? (at + 1) % controls.length
      : event.key === back
        ? (at - 1 + controls.length) % controls.length
        : event.key === "Home"
          ? 0
          : event.key === "End"
            ? controls.length - 1
            : null;
  if (to === null) return;
  event.preventDefault();
  controls[to]?.focus();
};
