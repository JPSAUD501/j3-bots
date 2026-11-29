// SPDX-License-Identifier: AGPL-3.0-or-later
// The folders the person gives bots from the desktop app (decision 0130), as
// the app answers them, decoded. Apart from `desktop.ts`, which every window
// loads, so only the main window, whose Settings use them, carries these.
import type { HostedBridge } from "@j3-bots/desktop-bridge";
import {
  DownloadsFolder,
  type GiveFolderRequest,
  GivenFolder,
} from "@j3-bots/desktop-bridge/folders";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { ask, hostedBridge } from "./desktop";

/** Picking a folder on this computer for bots, and forgetting one, in the desktop app. */
export interface DesktopFolders {
  /** This computer's Downloads; null when the app gave no answer the page understands. */
  readonly downloads: () => Promise<string | null>;
  /** Keeps Downloads, or a folder the person picks, for the server; null on no answer. */
  readonly give: (request: GiveFolderRequest) => Promise<GivenFolder | null>;
  /** The app no longer lists or reads the folder at `path`. */
  readonly forget: (path: string) => Promise<void>;
}

const decodeDownloads = Schema.decodeUnknownOption(DownloadsFolder);
const decodeGiven = Schema.decodeUnknownOption(GivenFolder);

const foldersOf = (bridge: HostedBridge): DesktopFolders => ({
  downloads: () =>
    ask(
      () => bridge.downloadsFolder(),
      (answer) => Option.map(decodeDownloads(answer), (d) => d.path),
    ),
  give: (request) => ask(() => bridge.giveFolder(request), decodeGiven),
  forget: (path) =>
    ask(
      () => bridge.forgetFolder(path),
      () => Option.some(undefined),
    ).then(() => undefined),
});

/** The folders of this computer, when this page runs in the desktop app. In a browser, `null`. */
export const desktopFolders: DesktopFolders | null =
  hostedBridge === null ? null : foldersOf(hostedBridge);
