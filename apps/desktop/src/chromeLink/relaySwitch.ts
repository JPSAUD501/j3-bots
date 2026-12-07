// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The switch that starts the app's executable as J3 Link's relay, and
 * nothing else (decision 0177): the launcher the browsers start gives it,
 * then their own arguments, the extension's origin first (`hostFiles.ts`).
 * The app's entry reads it before anything of the app runs (`start.ts`).
 */
export const RELAY_SWITCH = "--j3-link-relay";
