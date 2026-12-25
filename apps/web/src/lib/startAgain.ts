// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics globalDate:off -- the page's own clock, kept across a reload.

/** Two failures this close together are the same one, not cleared by what was tried. */
const SOON_MS = 60_000;

const RELOADED = "j3:reloaded";
const TRIED = "j3:triedAgain";
const DRAWN = "j3:drawnAgain";

/**
 * Whether `what` was already done in the last minute, in this tab and across
 * its reloads, noting that it is now. Yes where the tab keeps nothing: what
 * asks is about to do something that must not go round and round.
 */
const doneJustNow = (what: string): boolean => {
  try {
    const last = Number(sessionStorage.getItem(what));
    const now = Date.now();
    sessionStorage.setItem(what, String(now));
    return now - last < SOON_MS;
  } catch {
    return true;
  }
};

/** Loads the page again by itself, unless it just did and that changed nothing. */
export const reloadOnce = (): boolean => {
  if (doneJustNow(RELOADED)) return false;
  window.location.reload();
  return true;
};

/** Draws afresh, by itself, what has no room to ask; not again soon. */
export const drawOnce = (draw: () => void): void => {
  if (!doneJustNow(DRAWN)) draw();
};

/**
 * What "Try again" does on a screen that broke: draws it afresh; pressed
 * again soon, loads the page again; and again, opens the app at its start,
 * as an address can be what breaks it. `start` is where that is, or null in
 * a window that has only one page.
 */
export const tryAgain = (draw: () => void, start: string | null): void => {
  if (!doneJustNow(TRIED)) return draw();
  if (reloadOnce()) return;
  if (start === null) window.location.reload();
  else window.location.assign(start);
};
