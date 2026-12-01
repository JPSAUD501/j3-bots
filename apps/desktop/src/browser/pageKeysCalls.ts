// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Where a tab's page tells the main process it hears keys first, and which
 * key it left to the browser (pageKeys.preload.ts, pageKeys.ts). Kept apart
 * from both so the preload bundles nothing of the main process.
 */
export const PAGE_KEYS_CHANNEL = "j3-browser:page-keys";
