// SPDX-License-Identifier: AGPL-3.0-or-later
// J3 Link for Chrome (decision 0141), as the desktop app tells it, decoded,
// for Settings → Browser. Apart from `desktop.ts`, which every window loads,
// so only the main window carries these schemas.
import type { HostedBridge } from "@j3-bots/desktop-bridge";
import { ChromeLinkRequest, ChromeLinkState } from "@j3-bots/desktop-bridge/chromeLink";
import * as Schema from "effect/Schema";
import { useEffect, useState } from "react";
import { ask, following, hostedBridge } from "./desktop";

export interface DesktopChromeLink {
  /** Does what the page asks; answers the state after it, or `null` when the app gave no answer the page understands. */
  readonly ask: (request: ChromeLinkRequest) => Promise<ChromeLinkState | null>;
  /** Calls `listener` with the state each time it changes; answers a function that stops it. */
  readonly onChange: (listener: (state: ChromeLinkState) => void) => () => void;
}

const decodeState = Schema.decodeUnknownOption(ChromeLinkState);
const encodeRequest = Schema.encodeSync(ChromeLinkRequest);

const chromeLinkOf = (bridge: HostedBridge): DesktopChromeLink => ({
  ask: (request) => ask(() => bridge.chromeLink(encodeRequest(request)), decodeState),
  onChange: following((listener) => bridge.onChromeLink(listener), decodeState),
});

/** J3 Link, when this page runs in the desktop app. In a browser, `null`. */
export const desktopChromeLink: DesktopChromeLink | null =
  hostedBridge === null ? null : chromeLinkOf(hostedBridge);

/** J3 Link's state, as the app tells it; `null` until it has, and in a browser. */
export function useChromeLink(bridge: DesktopChromeLink | null): ChromeLinkState | null {
  const [state, setState] = useState<ChromeLinkState | null>(null);
  useEffect(() => {
    if (bridge === null) return;
    let live = true;
    const stop = bridge.onChange(setState);
    void bridge.ask({ _tag: "state" }).then((now) => {
      if (live && now !== null) setState((current) => current ?? now);
    });
    return () => {
      live = false;
      stop();
    };
  }, [bridge]);
  return state;
}
