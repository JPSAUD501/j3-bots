// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Where a tab's page asks the main process for what it kept before its tab
 * slept (pageSleep.preload.ts, pageSleep.ts). Apart from both so the preload
 * bundles nothing of the main process.
 */
export const PAGE_KEPT_CHANNEL = "j3-browser:page-kept";
