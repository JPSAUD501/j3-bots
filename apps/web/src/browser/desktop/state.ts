// SPDX-License-Identifier: AGPL-3.0-or-later
import type {
  BrowserDragOver,
  BrowserFound,
  BrowserInternalPage,
  BrowserPlace,
  BrowserStill,
  DesktopBrowserState,
  DesktopBrowserTab,
} from "@j3-bots/desktop-bridge";
import type { BrowserTabRef } from "@j3-bots/contracts";
import { siteOf } from "@j3-bots/client-runtime/presentation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { DesktopBrowserBridge } from "../../live/desktop";
import { hostOf } from "./loading";

// The desktop app's own browser, as a window's page follows it.

/** The browser as the app last told it; `null` until it has. */
export const useDesktopBrowser = (bridge: DesktopBrowserBridge): DesktopBrowserState | null =>
  useDesktopBrowserHere(bridge);

/**
 * The last still each window's page was sent, with the address its tab was
 * at, kept as its browser closes: a panel that opens again on the same tab,
 * still at that address, slides in with it.
 */
const lastStill = new WeakMap<
  DesktopBrowserBridge,
  { readonly still: BrowserStill; readonly url: string }
>();

/** The still picture of `tab` the app sent while the page covers it. */
export function useStillOf(bridge: DesktopBrowserBridge, tab: DesktopBrowserTab | null) {
  const [still, setStill] = useState<BrowserStill | null>(() => {
    const kept = lastStill.get(bridge);
    // A tab gone elsewhere since would slide in with a page it no longer shows.
    return kept !== undefined && kept.still.tab === tab?.ref && kept.url === tab.url
      ? kept.still
      : null;
  });
  const shown = useRef(tab);
  useLayoutEffect(() => {
    shown.current = tab;
  });
  useEffect(
    () =>
      bridge.onStill((sent) => {
        // Kept with its tab's address only by the hook that knows that tab: another one, such
        // as the menu's over a page in full screen, would keep it with an address it is not at.
        if (shown.current !== null && sent.tab === shown.current.ref)
          lastStill.set(bridge, { still: sent, url: shown.current.url });
        setStill(sent);
      }),
    [bridge],
  );
  return still !== null && still.tab === tab?.ref ? still.image : null;
}

/** How finding in `tab` went, the last the app said. */
export function useFoundIn(bridge: DesktopBrowserBridge, tab: BrowserTabRef | null) {
  const [found, setFound] = useState<BrowserFound | null>(null);
  useEffect(() => bridge.onFound(setFound), [bridge]);
  return found !== null && found.tab === tab ? found : null;
}

/** A tab dragged over this window from the other place's strip, while it is; `null` otherwise. */
export function useDragOver(bridge: DesktopBrowserBridge): BrowserDragOver | null {
  const [over, setOver] = useState<BrowserDragOver | null>(null);
  useEffect(() => bridge.onDragOver((next) => setOver(next.at === null ? null : next)), [bridge]);
  return over;
}

/** The tabs `place` holds, in order. */
export const tabsIn = (state: DesktopBrowserState, place: BrowserPlace) =>
  state.tabs.filter((tab) => tab.place === place);

/**
 * Whether the browser lives in its own window alone: the window is open and
 * holds every tab, so nothing waits beside the conversation.
 */
export const livesInWindow = (state: Pick<DesktopBrowserState, "tabs" | "windowOpen">) =>
  state.windowOpen && !state.tabs.some((tab) => tab.place === "panel");

/**
 * Whether the bar shows its downloads button, as Chrome's does: while a
 * download comes in, while one that began or ended is unseen, and while the
 * person `holds` the list (open, closing, the pointer or the keys on its
 * button), so it never goes from under them. Elsewhere the menu and its shortcut reach it.
 */
export const downloadsShown = (
  state: Pick<DesktopBrowserState, "downloads" | "downloadsUnseen">,
  holds: boolean,
) =>
  holds ||
  state.downloadsUnseen ||
  state.downloads.some((download) => download.state === "progressing");

/** The tab in front of `place`, if any. */
export const frontOf = (state: DesktopBrowserState, place: BrowserPlace) =>
  state.tabs.find((tab) => tab.ref === state.front[place]) ?? null;

/**
 * What a tab is called: its page's title, its site, or a new tab. `named`
 * names the app's own pages, and a new tab with `null`. While another page is
 * on its way, that page's site.
 */
export const tabName = (
  tab: DesktopBrowserTab,
  named: (page: BrowserInternalPage | null) => string,
) => {
  if (tab.pending !== null) return hostOf(tab.pending) || tab.pending;
  if (tab.internal !== null) return named(tab.internal);
  return tab.title.trim() !== "" && tab.url !== "" ? tab.title : siteOf(tab.url) || named(null);
};

/** The letter that stands for a site where its icon would be. */
export const siteLetter = (url: string, title: string) =>
  (siteOf(url) || title).trim().charAt(0).toLocaleUpperCase() || "·";

/** A file's size, as a person reads it. */
export const sizeText = (bytes: number, locale: string) => {
  const [value, unit] =
    bytes >= 1_000_000
      ? [bytes / 1_000_000, "megabyte"]
      : bytes >= 1_000
        ? [bytes / 1_000, "kilobyte"]
        : [bytes, "byte"];
  return new Intl.NumberFormat(locale, {
    style: "unit",
    unit,
    unitDisplay: "short",
    maximumFractionDigits: value >= 10 ? 0 : 1,
  }).format(value);
};

/**
 * The browser as each window's page last heard it: what opens in the page
 * starts from it, so its first frame already shows the tab in front.
 */
const lastState = new WeakMap<DesktopBrowserBridge, DesktopBrowserState>();

/** The desktop app's browser, in the desktop app; `null` elsewhere, or until the app has told it. */
export function useDesktopBrowserHere(
  bridge: DesktopBrowserBridge | null,
): DesktopBrowserState | null {
  const [state, setState] = useState<DesktopBrowserState | null>(() =>
    bridge === null ? null : (lastState.get(bridge) ?? null),
  );
  useEffect(() => {
    if (bridge === null) return;
    let live = true;
    const stop = bridge.onChange((now) => {
      lastState.set(bridge, now);
      setState(now);
    });
    void bridge.state().then((now) => {
      if (!live || now === null) return;
      if (!lastState.has(bridge)) lastState.set(bridge, now);
      setState((current) => current ?? now);
    });
    return () => {
      live = false;
      stop();
    };
  }, [bridge]);
  return state;
}
