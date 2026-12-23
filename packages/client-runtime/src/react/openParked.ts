// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserInput, BrowserTabRef, BrowserTabWhere } from "@j3-bots/contracts";
import { useEffect, useRef } from "react";
import { opensByItself } from "../presentation/browserTabs.ts";
import type { BrowserViewState } from "../stores/browserView.ts";

/**
 * Opens the tab a page view shows again, parked. By itself, when it opens so:
 * the person sees the page rather than a picture of it. Else once they press
 * for it, with the function this gives. Both wait for the view's socket, since
 * the list of tabs says a page is paused before its view is open. A press
 * stands for that tab until the page opens or fails to: the server gives an
 * opening up when the view's socket drops, so each new socket asks again. For
 * a view of the page only, never for a still of it.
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
  const kind = where?.kind;
  const problem = where?.kind === "parked" ? where.problem : undefined;
  // Before the one below: a page that opened while the socket was away is not asked for again.
  useEffect(() => {
    if (problem !== undefined || (kind !== undefined && kind !== "parked")) pressed.current = null;
  }, [kind, problem]);
  useEffect(() => {
    if (pressed.current !== tab) pressed.current = null;
    else if (tab !== null && connected) view?.send({ type: "open" });
  }, [tab, view, connected]);

  return () => {
    pressed.current = tab;
    if (connected) view?.send({ type: "open" });
  };
};
