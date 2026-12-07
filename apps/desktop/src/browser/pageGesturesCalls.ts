// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Where a tab's page asks the main process whether it may go back or
 * forward, and tells it to, for the person's swipe or a Mac mouse's back and
 * forward buttons (pageGestures.preload.ts, pageGestures.ts). Kept apart
 * from both so the preload bundles nothing of the main process.
 */
export const PAGE_GESTURES_CHANNEL = "j3-browser:page-gestures";
