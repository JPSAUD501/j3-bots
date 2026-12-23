// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserInput, BrowserTabRef, BrowserTabWhere } from "@j3-bots/contracts";
import { useEffect, useRef } from "react";
import { opensByItself } from "../presentation/browserTabs.ts";
import type { BrowserViewState } from "../stores/browserView.ts";

/**
 * Opens the tab a page view shows again, parked. By itself, when it opens so:
 * the person sees the page rather than a picture of it. Else once they press
 * for it, with the function this gives. Both wait for the view's socket, since
 * the list of tabs says a page is paused before its view is open: a press
 * meanwhile is kept for that tab. For a view of the page only, never for a
 * still of it.
 */
export const useOpenParked = (input: {
  /** The tab the view shows, or null with none. */
  readonly tab: BrowserTabRef | null;
  readonly where: BrowserTabWhere | null;
  readonly view: { readonly send: (input: BrowserInput) => void } | null;
  readonly state: BrowserViewState | null;
}): (() => void) => {
  const { tab, where, view, state } = input;
  const connected = state?.status._tag === "live";
  const opens = connected && opensByItself(where);
  useEffect(() => {
    if (opens) view?.send({ type: "open" });
  }, [view, opens]);

  const pressed = useRef<BrowserTabRef | null>(null);
  useEffect(() => {
    if (!connected || view === null) return;
    if (pressed.current !== null && pressed.current === tab) view.send({ type: "open" });
    pressed.current = null;
  }, [tab, view, connected]);

  return () => {
    if (connected && view !== null) view.send({ type: "open" });
    else pressed.current = tab;
  };
};
