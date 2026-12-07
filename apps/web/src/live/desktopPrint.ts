// SPDX-License-Identifier: AGPL-3.0-or-later
// The print preview of the desktop app's browser, as the app answers it,
// decoded. Only the preview loads it, the first time it opens, so a window
// that never prints carries none of this.
import type { HostedBridge } from "@j3-bots/desktop-bridge";
import {
  BrowserPrinter,
  PrintPreviewPlace,
  PrintPreviewResult,
  PrintRequest,
} from "@j3-bots/desktop-bridge/print";
import * as Schema from "effect/Schema";
import { ask, hostedBridge } from "./desktop";

export interface DesktopPrintBridge {
  /** The system's printers; none when the app gave no answer the page understands. */
  readonly printers: () => Promise<ReadonlyArray<BrowserPrinter>>;
  /** Shows a tab's page in the preview as it would print; `null` with no answer the page understands. */
  readonly preview: (request: PrintRequest) => Promise<PrintPreviewResult | null>;
  /** Prints a tab's page as the preview set it: to its printer, or to a PDF saved where the person picks. */
  readonly print: (request: PrintRequest) => void;
  /** Where the preview's pages are drawn, or that the preview is closed. */
  readonly place: (place: PrintPreviewPlace) => void;
  /** Calls `listener` each time Escape is pressed in the preview's pages; answers a function that stops it. */
  readonly onEscape: (listener: () => void) => () => void;
}

const decodePrinters = Schema.decodeUnknownOption(Schema.Array(BrowserPrinter));
const encodeRequest = Schema.encodeSync(PrintRequest);
const decodeResult = Schema.decodeUnknownOption(PrintPreviewResult);
const encodePlace = Schema.encodeSync(PrintPreviewPlace);

const printOf = (bridge: HostedBridge): DesktopPrintBridge => ({
  printers: () => ask(() => bridge.browserPrinters(), decodePrinters).then((found) => found ?? []),
  preview: (request) => ask(() => bridge.browserPrintPreview(encodeRequest(request)), decodeResult),
  print: (request) => {
    bridge.browserPrint(encodeRequest(request));
  },
  place: (place) => {
    bridge.placePrintPreview(encodePlace(place));
  },
  onEscape: (listener) => {
    const stop = bridge.onBrowserPrintEscape(listener);
    return () => {
      if (typeof stop === "function") stop();
    };
  },
});

/** The print preview's calls, when this page runs in the desktop app. In a browser, `null`. */
export const desktopPrint: DesktopPrintBridge | null =
  hostedBridge === null ? null : printOf(hostedBridge);
