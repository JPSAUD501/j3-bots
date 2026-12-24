// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Settings } from "@j3-bots/contracts";

/** The page that says what usage data holds, what it never holds, and how to turn it off. */
export const USAGE_DATA_DOCS =
  "https://github.com/JPSAUD501/j3-bots/blob/main/docs/product/usage-data.md";

/**
 * The usage data switch as Settings shows it, or null on a server without
 * usage data. `heldOff`: the server's environment keeps it off, whatever
 * the switch says, so the switch shows off and cannot be turned.
 */
export interface UsageDataSwitch {
  readonly checked: boolean;
  readonly heldOff: boolean;
}

export const usageDataSwitch = (settings: Settings | null): UsageDataSwitch | null => {
  const telemetry = settings?.telemetry;
  if (telemetry === undefined) return null;
  return { checked: !telemetry.heldOff && telemetry.enabled, heldOff: telemetry.heldOff };
};
