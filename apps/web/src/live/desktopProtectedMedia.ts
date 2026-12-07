// SPDX-License-Identifier: AGPL-3.0-or-later
// Protected video in the desktop app's browser (decision 0177), as the app
// tells it, decoded, for Settings → Browser. Apart from `desktop.ts`, which
// every window loads, so only the main window carries this schema.
import type { HostedBridge } from "@j3-bots/desktop-bridge";
import { ProtectedMediaState } from "@j3-bots/desktop-bridge/protectedMedia";
import * as Schema from "effect/Schema";
import { useEffect, useState } from "react";
import { ask, following, hostedBridge } from "./desktop";

export interface DesktopProtectedMedia {
  /** The state now; `null` when the app gave no answer the page understands. */
  readonly state: () => Promise<ProtectedMediaState | null>;
  /** Calls `listener` with the state each time it changes; answers a function that stops it. */
  readonly onChange: (listener: (state: ProtectedMediaState) => void) => () => void;
}

const decodeState = Schema.decodeUnknownOption(ProtectedMediaState);

const protectedMediaOf = (bridge: HostedBridge): DesktopProtectedMedia => ({
  state: () => ask(() => bridge.protectedMedia(), decodeState),
  onChange: following((listener) => bridge.onProtectedMedia(listener), decodeState),
});

/** Protected video, when this page runs in the desktop app. In a browser, `null`. */
export const desktopProtectedMedia: DesktopProtectedMedia | null =
  hostedBridge === null ? null : protectedMediaOf(hostedBridge);

/** Protected video's state, as the app tells it; `null` until it has. */
export function useProtectedMedia(bridge: DesktopProtectedMedia): ProtectedMediaState | null {
  const [state, setState] = useState<ProtectedMediaState | null>(null);
  useEffect(() => {
    let live = true;
    const stop = bridge.onChange(setState);
    void bridge.state().then((now) => {
      if (live && now !== null) setState((current) => current ?? now);
    });
    return () => {
      live = false;
      stop();
    };
  }, [bridge]);
  return state;
}
