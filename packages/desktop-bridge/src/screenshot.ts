// SPDX-License-Identifier: AGPL-3.0-or-later
import { BrowserTabRef } from "@j3-bots/contracts";
import * as Schema from "effect/Schema";
import { ScreenshotTo } from "./browser.ts";

// A screenshot of a page in the desktop app's browser: the picture the main
// process takes, which the window's page crops and draws on, and the picture
// it gives back to copy or save. Apart from the browser's own commands, on
// channels of their own, so only the screenshot's editor, which a window
// loads the first time it takes one, carries these schemas.

/** What a screenshot takes: what the tab shows, or the whole page. */
export const ScreenshotArea = Schema.Literals(["visible", "page"]);
export type ScreenshotArea = typeof ScreenshotArea.Type;

/** The most bytes a screenshot's PNG may hold, either way: a whole page is at most 16,384 pixels tall. */
export const MAX_SCREENSHOT_BYTES = 128 * 1024 * 1024;

const Png = Schema.Uint8Array.check(
  Schema.makeFilter(
    (bytes: Uint8Array) =>
      (bytes.byteLength > 0 && bytes.byteLength <= MAX_SCREENSHOT_BYTES) ||
      "a picture of at most 128 MiB",
  ),
);

/** The window's page asks for a picture of `tab`'s page. */
export const ScreenshotRequest = Schema.Struct({ tab: BrowserTabRef, area: ScreenshotArea });
export type ScreenshotRequest = typeof ScreenshotRequest.Type;

/** The picture, as a PNG, or that none could be taken. */
export const ScreenshotTaken = Schema.Union([
  Schema.TaggedStruct("taken", { png: Png }),
  Schema.TaggedStruct("failed", {}),
]);
export type ScreenshotTaken = typeof ScreenshotTaken.Type;

/** The picture as the person made it, a PNG, to copy or to save where they pick. */
export const ScreenshotKeep = Schema.Struct({ tab: BrowserTabRef, png: Png, to: ScreenshotTo });
export type ScreenshotKeep = typeof ScreenshotKeep.Type;
