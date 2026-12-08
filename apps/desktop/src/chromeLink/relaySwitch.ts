// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The switch that starts the app's executable as J3 Link's relay, and
 * nothing else (decision 0177): the launcher the browsers start gives it,
 * then their own arguments, the extension's origin first (`hostFiles.ts`).
 * The app's entry reads it before anything of the app runs (`start.ts`).
 */
export const RELAY_SWITCH = "--j3-link-relay";

/**
 * The arguments that start the app's executable as the relay, last before
 * the browser's own: its switch, then `--`. Electron refuses to start when any
 * argument but `--` follows one that looks like a URL, as the extension's
 * origin does, and on Windows Chrome gives `--parent-window` after it (Read,
 * electron `shell/app/command_line_args.cc`, `CheckCommandLineArguments`);
 * after `--`, Chromium reads none of the browser's arguments as its own
 * switches either (Read, chromium `base/command_line.cc`).
 */
export const RELAY_ARGUMENTS: ReadonlyArray<string> = [RELAY_SWITCH, "--"];
