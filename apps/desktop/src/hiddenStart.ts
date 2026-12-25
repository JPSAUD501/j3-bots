// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The switch the system's start gives the app (`autostart.ts`): it opens in
 * the tray only. A restart a person asked for drops it (`restart.ts`).
 */
export const HIDDEN_SWITCH = "--hidden";

/** Whether a launch with `argv` is the system's, as the operator signed in. */
export const startsHidden = (argv: ReadonlyArray<string>): boolean => argv.includes(HIDDEN_SWITCH);
