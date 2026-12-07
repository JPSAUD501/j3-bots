// SPDX-License-Identifier: AGPL-3.0-or-later
import { BrowserAppId } from "@j3-bots/desktop-bridge";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/**
 * The switch that starts the app as J3 Browser: the browser's own window,
 * without the main one (`browserLaunch.ts`). A restart drops it (`restart.ts`).
 */
export const BROWSER_SWITCH = "--browser";

/**
 * The switch that opens an installed app's window (decision 0175), without
 * the main one, followed by `=` and the app's id: what the system's shortcut
 * to the app starts. A restart drops it too.
 */
export const BROWSER_APP_SWITCH = "--browser-app";

const decodeAppId = Schema.decodeUnknownOption(BrowserAppId);

/** Whether a launch, with `args`, asks for the browser's own window. */
export const opensBrowser = (args: ReadonlyArray<string>): boolean => args.includes(BROWSER_SWITCH);

/** The installed app whose window a launch with `args` asks for, if any. */
export const opensApp = (args: ReadonlyArray<string>): BrowserAppId | null => {
  for (const arg of args) {
    if (!arg.startsWith(`${BROWSER_APP_SWITCH}=`)) continue;
    return Option.getOrNull(decodeAppId(arg.slice(BROWSER_APP_SWITCH.length + 1)));
  }
  return null;
};

/** Whether `arg` is one of the browser's switches, which a restart drops. */
export const isBrowserSwitch = (arg: string): boolean =>
  arg === BROWSER_SWITCH || arg.startsWith(`${BROWSER_APP_SWITCH}=`);
