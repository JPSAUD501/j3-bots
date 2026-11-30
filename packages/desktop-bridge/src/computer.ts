// SPDX-License-Identifier: AGPL-3.0-or-later
import { ComputerFolders, ComputerPath } from "@j3-bots/contracts";
import * as Schema from "effect/Schema";

/**
 * Whether bots may use this computer, as Settings → This computer shows it
 * (decision 0143):
 *
 * - `available`: the app is connected to a server of the person's, not
 *   running the bots itself, so the computer link can run;
 * - `on`: the person let bots use this computer;
 * - `folders`: the folders the file tools work in, as the person added them;
 * - `connected`: the link is up now.
 */
export const ComputerLinkState = Schema.Struct({
  available: Schema.Boolean,
  on: Schema.Boolean,
  folders: ComputerFolders,
  connected: Schema.Boolean,
});
export type ComputerLinkState = typeof ComputerLinkState.Type;

/** Turns bots on this computer on or off. */
export const ComputerOnRequest = Schema.Struct({ on: Schema.Boolean });
export type ComputerOnRequest = typeof ComputerOnRequest.Type;

/** A folder the person takes away from the file tools. */
export const ComputerFolderRequest = Schema.Struct({ folder: ComputerPath });
export type ComputerFolderRequest = typeof ComputerFolderRequest.Type;
