// SPDX-License-Identifier: AGPL-3.0-or-later
import type {
  BrowserFound,
  BrowserInternalPage,
  BrowserStill,
  DesktopBrowserState,
  DesktopBrowserTab,
  DesktopBrowserWindow,
  DesktopDownload,
} from "@j3-bots/desktop-bridge";
import type { BrowserTabRef } from "@j3-bots/contracts";
import { numberFormat, siteOf } from "@j3-bots/client-runtime/presentation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { DesktopBrowserBridge } from "../../live/desktop";
import { hostOf } from "./loading";

// The desktop app's own browser, as a window's page follows it.

/** The browser as the app last told it; `null` until it has. */
export const useDesktopBrowser = (bridge: DesktopBrowserBridge): DesktopBrowserState | null =>
  useDesktopBrowserHere(bridge);

/**
 * The last still each window's page was sent, with the address its tab was
 * at, kept as its browser closes: a browser that opens again on the same tab,
 * still at that address, starts from it.
 */
const lastStill = new WeakMap<
  DesktopBrowserBridge,
  { readonly still: BrowserStill; readonly url: string }
>();

/** The still pictures of `tab`, and of its docked developer tools, the app sent while the page covers them. */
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
  return still !== null && still.tab === tab?.ref ? still : null;
}

/** How finding in `tab` went, the last the app said. */
export function useFoundIn(bridge: DesktopBrowserBridge, tab: BrowserTabRef | null) {
  const [found, setFound] = useState<BrowserFound | null>(null);
  useEffect(() => bridge.onFound(setFound), [bridge]);
  return found !== null && found.tab === tab ? found : null;
}

/**
 * Whether the bar shows its downloads button, as Chrome's does: while a
 * download comes in or is paused, while one waits on the person's answer to
 * a warning, while one that began or ended is unseen, and while the person
 * `holds` the bubble (open, closing, the pointer or the keys on its button),
 * so it never goes from under them. Elsewhere the menu and its shortcut
 * reach the downloads page.
 */
export const downloadsShown = (
  state: Pick<DesktopBrowserState, "downloads" | "downloadsUnseen">,
  holds: boolean,
) =>
  holds ||
  state.downloadsUnseen ||
  state.downloads.some(
    (download) =>
      download.state === "progressing" || download.state === "paused" || download.danger !== null,
  );

/**
 * How far the downloads coming in are together, for the ring around the
 * bar's button, as Chrome draws it: their share received, from 0 to 1;
 * `"unknown"` while one of them has no size, which turns a quarter ring;
 * `null` while none comes in.
 */
export const downloadsProgress = (
  downloads: ReadonlyArray<DesktopDownload>,
): number | "unknown" | null => {
  const coming = downloads.filter((download) => download.state === "progressing");
  if (coming.length === 0) return null;
  if (coming.some((download) => download.total === 0)) return "unknown";
  const total = coming.reduce((sum, download) => sum + download.total, 0);
  const received = coming.reduce((sum, download) => sum + download.received, 0);
  return Math.min(1, received / total);
};

/** How many seconds `download` still takes at the speed it comes in now; `null` when that is not known. */
export const secondsLeft = (download: DesktopDownload): number | null =>
  download.state === "progressing" && download.speed > 0 && download.total > download.received
    ? Math.ceil((download.total - download.received) / download.speed)
    : null;

/** A time as long as `seconds`, as a person reads it: in seconds, minutes, or hours. */
export const durationText = (seconds: number, locale: string) => {
  const [value, unit] =
    seconds < 60
      ? [seconds, "second"]
      : seconds < 3600
        ? [Math.round(seconds / 60), "minute"]
        : [Math.round(seconds / 3600), "hour"];
  return numberFormat(locale, { style: "unit", unit, unitDisplay: "long" }).format(value);
};

/** The browser's window whose page this is; `null` in another of the app's pages. */
export const windowHere = (state: DesktopBrowserState): DesktopBrowserWindow | null =>
  state.windows.find((each) => each.id === state.here) ?? null;

/** The tabs of the window whose page this is, in its strip's order. */
export const tabsHere = (state: DesktopBrowserState): ReadonlyArray<DesktopBrowserTab> => {
  const here = windowHere(state);
  if (here === null) return [];
  const byRef = new Map(state.tabs.map((tab) => [tab.ref, tab]));
  return here.tabs.flatMap((ref) => byRef.get(ref) ?? []);
};

/** The tab in front in the window whose page this is, if any. */
export const frontOf = (state: DesktopBrowserState): DesktopBrowserTab | null => {
  const front = windowHere(state)?.front ?? null;
  return front === null ? null : (state.tabs.find((tab) => tab.ref === front) ?? null);
};

/** Whether `tab` is in front of the browser's window the person is using. */
export const inFrontOfPerson = (state: DesktopBrowserState, tab: BrowserTabRef): boolean =>
  state.windows.some((each) => each.focused && each.front === tab);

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
  return numberFormat(locale, {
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
