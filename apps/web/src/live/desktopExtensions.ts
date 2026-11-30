// SPDX-License-Identifier: AGPL-3.0-or-later
// The extensions of the desktop app's browser (decision 0129), as the app
// tells them, decoded: the extensions page, the toolbar's buttons and
// Settings → Browser read them. Apart from `desktop.ts`, which every window
// loads, so a window that shows no extension, such as quick access, carries
// none of these schemas.
import { BrowserExtensionId } from "@j3-bots/contracts";
import type { HostedBridge } from "@j3-bots/desktop-bridge";
import {
  DesktopExtensions,
  ExtensionActions,
  ExtensionPress,
} from "@j3-bots/desktop-bridge/extensions";
import * as Schema from "effect/Schema";
import { useEffect, useState } from "react";
import { ask, following, hostedBridge } from "./desktop";

export interface DesktopExtensionsBridge {
  /** The extensions now; `null` when the app gave no answer the page understands. */
  readonly state: () => Promise<DesktopExtensions | null>;
  /** Calls `listener` with the extensions each time they change; answers a function that stops it. */
  readonly onChange: (listener: (extensions: DesktopExtensions) => void) => () => void;
  /** The extensions' toolbar buttons now; `null` when the app gave no answer the page understands. */
  readonly actions: () => Promise<ExtensionActions | null>;
  /** Calls `listener` each time an extension's button changes; answers a function that stops it. */
  readonly onActions: (listener: () => void) => () => void;
  /** Presses the button of an extension that shows no popup. */
  readonly press: (press: ExtensionPress) => void;
  /** Calls `listener` with each extension that asks to show its popup; answers a function that stops it. */
  readonly onPopupAsked: (listener: (extension: BrowserExtensionId) => void) => () => void;
}

const decodeExtensions = Schema.decodeUnknownOption(DesktopExtensions);
const decodeActions = Schema.decodeUnknownOption(ExtensionActions);
const encodePress = Schema.encodeSync(ExtensionPress);
const decodeExtensionId = Schema.decodeUnknownOption(BrowserExtensionId);

const extensionsOf = (bridge: HostedBridge): DesktopExtensionsBridge => ({
  state: () => ask(() => bridge.browserExtensions(), decodeExtensions),
  onChange: following((listener) => bridge.onBrowserExtensions(listener), decodeExtensions),
  actions: () => ask(() => bridge.extensionActions(), decodeActions),
  onActions: (listener) => {
    const stop = bridge.onExtensionActions(listener);
    return () => {
      if (typeof stop === "function") stop();
    };
  },
  press: (press) => {
    bridge.pressExtension(encodePress(press));
  },
  onPopupAsked: following((listener) => bridge.onExtensionPopup(listener), decodeExtensionId),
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
