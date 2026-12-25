// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Schema from "effect/Schema";

/**
 * Whether bots may use this computer, as Settings → This computer shows it
 * (decision 0148), in an app connected to a server of the person's:
 *
 * - `on`: bots may use this computer, as they do until the person turns it off;
 * - `connected`: the link is up now.
 */
export const ComputerLinkState = Schema.Struct({
  on: Schema.Boolean,
  connected: Schema.Boolean,
});
export type ComputerLinkState = typeof ComputerLinkState.Type;

/** Turns bots on this computer on or off. */
export const ComputerOnRequest = Schema.Struct({ on: Schema.Boolean });
export type ComputerOnRequest = typeof ComputerOnRequest.Type;
