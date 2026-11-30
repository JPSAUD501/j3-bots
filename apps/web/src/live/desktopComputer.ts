// SPDX-License-Identifier: AGPL-3.0-or-later
// Whether bots may use this computer (decision 0143), as the desktop app
// answers it, decoded. Apart from `desktop.ts`, which every window loads, so
// only the main window, whose Settings shows it, carries this schema.
import type { HostedBridge } from "@j3-bots/desktop-bridge";
import { ComputerLinkState } from "@j3-bots/desktop-bridge/computer";
import * as Schema from "effect/Schema";
import { ask, hostedBridge } from "./desktop";

/** Settings → This computer, as the desktop app keeps it; each answers the state after it, or null. */
export interface DesktopComputer {
  readonly state: () => Promise<ComputerLinkState | null>;
  readonly setOn: (on: boolean) => Promise<ComputerLinkState | null>;
  /** Asks the person for a folder, in the system's own dialog. */
  readonly addFolder: () => Promise<ComputerLinkState | null>;
  readonly removeFolder: (folder: string) => Promise<ComputerLinkState | null>;
}

const decodeState = Schema.decodeUnknownOption(ComputerLinkState);

const computerOf = (bridge: HostedBridge): DesktopComputer => ({
  state: () => ask(() => bridge.computerLink(), decodeState),
  setOn: (on) => ask(() => bridge.setComputerLink(on), decodeState),
  addFolder: () => ask(() => bridge.addComputerFolder(), decodeState),
  removeFolder: (folder) => ask(() => bridge.removeComputerFolder(folder), decodeState),
});

/** This computer, when this page runs in the desktop app. In a browser, `null`. */
export const desktopComputer: DesktopComputer | null =
  hostedBridge === null ? null : computerOf(hostedBridge);
