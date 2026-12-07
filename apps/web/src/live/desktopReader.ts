// SPDX-License-Identifier: AGPL-3.0-or-later
// Reader mode's controls in the desktop app's browser: how the article looks,
// and reading it aloud, decoded. Only the controls load it, the first time
// they show.
import type { HostedBridge } from "@j3-bots/desktop-bridge";
import {
  ReaderLook,
  ReaderMark,
  type ReaderText,
  ReaderTextAnswer,
  ReaderTextRequest,
} from "@j3-bots/desktop-bridge/reader";
import type { BrowserTabRef } from "@j3-bots/contracts";
import * as Schema from "effect/Schema";
import { ask, following, hostedBridge } from "./desktop";

export interface DesktopReaderBridge {
  /** Sets how every article looks, in every tab; the app keeps it between launches. */
  readonly look: (look: ReaderLook) => void;
  /** How every article looks now; `null` if the app does not say. */
  readonly lookNow: () => Promise<ReaderLook | null>;
  /** Calls `listener` with each look set, from any window; answers a function that stops it. */
  readonly onLook: (listener: (look: ReaderLook) => void) => () => void;
  /** The sentences of `tab`'s article; `null` with none shown. */
  readonly text: (tab: BrowserTabRef) => Promise<ReaderText | null>;
  /** Marks what of the tab's article is being read aloud. */
  readonly mark: (mark: ReaderMark) => void;
}

const encodeLook = Schema.encodeSync(ReaderLook);
const decodeLook = Schema.decodeUnknownOption(ReaderLook);
const encodeTextRequest = Schema.encodeSync(ReaderTextRequest);
const decodeText = Schema.decodeUnknownOption(ReaderTextAnswer);
const encodeMark = Schema.encodeSync(ReaderMark);

const readerOf = (bridge: HostedBridge): DesktopReaderBridge => ({
  look: (look) => {
    bridge.browserReaderLook(encodeLook(look));
  },
  lookNow: () => ask(() => bridge.browserReaderLookNow(), decodeLook),
  onLook: following((listener) => bridge.onBrowserReaderLook(listener), decodeLook),
  text: (tab) => ask(() => bridge.browserReaderText(encodeTextRequest({ tab })), decodeText),
  mark: (mark) => {
    bridge.browserReaderMark(encodeMark(mark));
  },
});

/** Reader mode's calls, when this page runs in the desktop app. In a browser, `null`. */
export const desktopReader: DesktopReaderBridge | null =
  hostedBridge === null ? null : readerOf(hostedBridge);
