// SPDX-License-Identifier: AGPL-3.0-or-later
// The extensions of the desktop app's browser (decision 0129), as the app
// tells them, decoded: the extensions page, the toolbar's buttons and
// Settings → Browser read them. Apart from `desktop.ts`, which every window
// loads, so a window that shows no extension, such as quick access, carries
// none of these schemas.
import type { BrowserExtensionId } from "@j3-bots/contracts";
import type { HostedBridge } from "@j3-bots/desktop-bridge";
import {
  DesktopExtensions,
  ExtensionButtons,
  ExtensionErrors,
  ExtensionPanelPlacement,
  ExtensionPanelStill,
  ExtensionPress,
  ExtensionPressAsked,
  ExtensionSitesHere,
} from "@j3-bots/desktop-bridge/extensions";
import * as Schema from "effect/Schema";
import { useEffect, useState } from "react";
import { ask, following, hostedBridge } from "./desktop";

export interface DesktopExtensionsBridge {
  /** The extensions now; `null` when the app gave no answer the page understands. */
  readonly state: () => Promise<DesktopExtensions | null>;
  /** Calls `listener` with the extensions each time they change; answers a function that stops it. */
  readonly onChange: (listener: (extensions: DesktopExtensions) => void) => () => void;
  /** The errors `extension` reported, the latest first; `null` when the app gave no answer the page understands. */
  readonly errors: (extension: BrowserExtensionId) => Promise<ExtensionErrors | null>;
  /**
   * The extensions' toolbar buttons now, as they show on the tab `tab`
   * (`extensionTab`); `null` when the app gave no answer the page understands.
   */
  readonly buttons: (tab: number) => Promise<ExtensionButtons | null>;
  /** Calls `listener` each time an extension's button changes; answers a function that stops it. */
  readonly onButtons: (listener: () => void) => () => void;
  /**
   * The extensions' site access on the page of the tab `tab` (`extensionTab`),
   * asked again as `onButtons` calls; `null` when the app gave no answer the
   * page understands.
   */
  readonly sites: (tab: number) => Promise<ExtensionSitesHere | null>;
  /** Presses the button of an extension that shows no popup. */
  readonly press: (press: ExtensionPress) => void;
  /**
   * Calls `listener` with each press on an extension's button the app asks
   * for: the extension's own ask for its popup, or the person's, from the
   * page's menu; answers a function that stops it.
   */
  readonly onPressAsked: (listener: (asked: ExtensionPressAsked) => void) => () => void;
  /** Where this window draws its side panel's page, or that it draws none. */
  readonly placePanel: (placement: ExtensionPanelPlacement) => void;
  /** Calls `listener` with each still picture of the side panel, while the page covers it. */
  readonly onPanelStill: (listener: (still: ExtensionPanelStill) => void) => () => void;
}

const decodeExtensions = Schema.decodeUnknownOption(DesktopExtensions);
const decodeErrors = Schema.decodeUnknownOption(ExtensionErrors);
const decodeButtons = Schema.decodeUnknownOption(ExtensionButtons);
const decodeSitesHere = Schema.decodeUnknownOption(ExtensionSitesHere);
const encodePress = Schema.encodeSync(ExtensionPress);
const decodePressAsked = Schema.decodeUnknownOption(ExtensionPressAsked);
const encodePanelPlacement = Schema.encodeSync(ExtensionPanelPlacement);
const decodePanelStill = Schema.decodeUnknownOption(ExtensionPanelStill);

const extensionsOf = (bridge: HostedBridge): DesktopExtensionsBridge => ({
  state: () => ask(() => bridge.browserExtensions(), decodeExtensions),
  onChange: following((listener) => bridge.onBrowserExtensions(listener), decodeExtensions),
  errors: (extension) => ask(() => bridge.browserExtensionErrors(extension), decodeErrors),
  buttons: (tab) => ask(() => bridge.extensionButtons(tab), decodeButtons),
  sites: (tab) => ask(() => bridge.extensionSites(tab), decodeSitesHere),
  onButtons: (listener) => {
    const stop = bridge.onExtensionButtons(listener);
    return () => {
      if (typeof stop === "function") stop();
    };
  },
  press: (press) => {
    bridge.pressExtension(encodePress(press));
  },
  onPressAsked: following((listener) => bridge.onExtensionPressAsked(listener), decodePressAsked),
  placePanel: (placement) => {
    bridge.placeExtensionPanel(encodePanelPlacement(placement));
  },
  onPanelStill: following((listener) => bridge.onExtensionPanelStill(listener), decodePanelStill),
});

/** The browser's extensions, when this page runs in the desktop app. In a browser, `null`. */
export const desktopExtensions: DesktopExtensionsBridge | null =
  hostedBridge === null ? null : extensionsOf(hostedBridge);

/** The extensions as this page last heard them: what opens in it starts from them. */
const lastExtensions = new WeakMap<DesktopExtensionsBridge, DesktopExtensions>();

/** The browser's extensions, as the app tells them; `null` until it has. */
export function useDesktopExtensions(bridge: DesktopExtensionsBridge): DesktopExtensions | null {
  const [state, setState] = useState<DesktopExtensions | null>(
    () => lastExtensions.get(bridge) ?? null,
  );
  useEffect(() => {
    let live = true;
    const stop = bridge.onChange((now) => {
      lastExtensions.set(bridge, now);
      setState(now);
    });
    void bridge.state().then((now) => {
      if (!live || now === null) return;
      if (!lastExtensions.has(bridge)) lastExtensions.set(bridge, now);
      setState((current) => current ?? now);
    });
    return () => {
      live = false;
      stop();
    };
  }, [bridge]);
  return state;
}
