// SPDX-License-Identifier: AGPL-3.0-or-later
// The screenshot of a page in the desktop app's browser, as the app takes it
// and keeps it, decoded. Only the screenshot's editor loads it, the first
// time one is taken, so a window that takes none carries none of this.
import type { HostedBridge } from "@j3-bots/desktop-bridge";
import {
  ScreenshotKeep,
  ScreenshotRequest,
  ScreenshotTaken,
} from "@j3-bots/desktop-bridge/screenshot";
import * as Schema from "effect/Schema";
import { ask, hostedBridge } from "./desktop";

export interface DesktopScreenshotBridge {
  /** A picture of a tab's page; `null` with no answer the page understands. */
  readonly take: (request: ScreenshotRequest) => Promise<ScreenshotTaken | null>;
  /** Copies the picture, or asks where to save it and saves it there. */
  readonly keep: (keep: ScreenshotKeep) => void;
}

const encodeRequest = Schema.encodeSync(ScreenshotRequest);
const decodeTaken = Schema.decodeUnknownOption(ScreenshotTaken);
const encodeKeep = Schema.encodeSync(ScreenshotKeep);

const screenshotOf = (bridge: HostedBridge): DesktopScreenshotBridge => ({
  take: (request) => ask(() => bridge.browserScreenshotTake(encodeRequest(request)), decodeTaken),
  keep: (keep) => {
    bridge.browserScreenshotKeep(encodeKeep(keep));
  },
});

/** The screenshot's calls, when this page runs in the desktop app. In a browser, `null`. */
export const desktopScreenshot: DesktopScreenshotBridge | null =
  hostedBridge === null ? null : screenshotOf(hostedBridge);
