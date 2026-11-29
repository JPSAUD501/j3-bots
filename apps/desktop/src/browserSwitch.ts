// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The switch that starts the app as J3 Browser: the browser's own window,
 * without the main one (`browserLaunch.ts`). A restart drops it (`restart.ts`).
 */
export const BROWSER_SWITCH = "--browser";

/** Whether a launch, with `args`, asks for the browser's own window. */
export const opensBrowser = (args: ReadonlyArray<string>): boolean => args.includes(BROWSER_SWITCH);
