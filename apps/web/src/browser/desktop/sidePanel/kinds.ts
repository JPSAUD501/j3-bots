// SPDX-License-Identifier: AGPL-3.0-or-later
import type { KeyWith } from "@j3-bots/i18n";

/**
 * What the side panel shows of the browser's own. An extension's panel
 * (`chrome.sidePanel`) shows in the same place, one panel at a time, as in
 * Chrome.
 */
export type SidePanelKind = "readingList" | "reader";

/** Each panel's name, at its top and in the picker of panels. */
export const SIDE_PANEL_NAMES: Record<SidePanelKind, KeyWith> = {
  readingList: "desktopBrowser.readingList.title",
  reader: "desktopBrowser.reader",
};
