// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The switch that starts the app's executable as the process that shows a
 * run's windows on Wayland, and nothing else (decision 0193). The app's entry
 * reads it before anything of the app runs (`start.ts`).
 */
export const OVERLAY_SWITCH = "--j3-screen-overlay";

/**
 * The arguments that start it, after the app's own: on X11, which a Wayland
 * desktop keeps for older apps and where alone an app's window stands above
 * the others and where the app puts it.
 */
export const OVERLAY_ARGUMENTS: ReadonlyArray<string> = ["--ozone-platform=x11", OVERLAY_SWITCH];

/** Asks for the `PagesLook` from the preload that puts it in the page's storage; answered at once. */
export const PAGES_LOOK_CHANNEL = "j3bots:overlay-pages-look";
