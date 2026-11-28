// SPDX-License-Identifier: AGPL-3.0-or-later
import type {
  BrowserPlace,
  BrowserSuggestion,
  DesktopBrowserCommand,
  DesktopBrowserTab,
} from "@j3-bots/desktop-bridge";
import { siteOf } from "@j3-bots/client-runtime/presentation";
import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useState } from "react";
import { useI18n } from "../../app/context";
import { Button } from "../../components/ui/button";
import { useCovered } from "../../lib/covered";
import type { DesktopBrowserBridge } from "../../live/desktop";
import { BOOKMARKS_BAR } from "@j3-bots/contracts";
import { childrenOf, type DesktopBookmarks } from "./bookmarks/library";
import { InternalPage } from "./internal/InternalPage";
import { SiteTile } from "./SiteTile";
import { useStillOf } from "./state";

// Where the tab in front is drawn. The page itself is the app's view, laid
// over this area by the main process; the area tells it where it is. What
// the app draws instead: a new tab's start, with the bookmarks bar's pages
// and the sites used most, the app's own pages (the bookmarks, the
// history), a page that failed to open, and
// a still picture of the page while something of the window lies over it:
// the browser's own menus and lists, which `covered` tells, or any of the
// app's dialogs, which leave the area hidden from assistive technology.

/** How long the area follows its own place after it appears, while its pane slides in. */
const SETTLING_MS = 600;

export function PageArea({
  bridge,
  tab,
  place,
  covered,
  strip,
  addressRef,
  command,
  bookmarks,
  onSignIns,
}: {
  readonly bridge: DesktopBrowserBridge;
  readonly tab: DesktopBrowserTab | null;
  readonly place: BrowserPlace;
  readonly covered: boolean;
  /** Above the page, which moves down for it: finding in the page, and the prompts about it. */
  readonly strip?: ReactNode;
  readonly addressRef: RefObject<HTMLInputElement | null>;
  readonly command: (command: DesktopBrowserCommand) => void;
  readonly bookmarks: DesktopBookmarks | null;
  readonly onSignIns?: (() => void) | undefined;
}) {
  const { t } = useI18n();
  const [area, setArea] = useState<HTMLDivElement | null>(null);
  const underDialog = useCovered(area);
  const hidden = covered || underDialog || tab?.held === true;
  const still = useStillOf(bridge, tab?.ref ?? null);

  useLayoutEffect(() => {
    const element = area;
    if (element === null) return;
    let last = "";
    const report = () => {
      const { left, top, width, height } = element.getBoundingClientRect();
      const placement = {
        bounds: width > 0 && height > 0 ? { x: left, y: top, width, height } : null,
        covered: hidden,
      };
      const said = `${left} ${top} ${width} ${height} ${hidden}`;
      if (said === last) return;
      last = said;
      bridge.place(placement);
    };
    report();
    const observer = new ResizeObserver(report);
    observer.observe(element);
    window.addEventListener("resize", report);
    // A pane that slides in moves the area without resizing it.
    const until = performance.now() + SETTLING_MS;
    let frame = requestAnimationFrame(function follow(now) {
      report();
      if (now < until) frame = requestAnimationFrame(follow);
    });
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", report);
    };
  }, [bridge, area, hidden]);
  // Gone, the tab is drawn nowhere in this window.
  useEffect(() => () => bridge.place({ bounds: null, covered: false }), [bridge]);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col bg-background">
      {strip}
      <div ref={setArea} className="relative min-h-0 flex-1">
        {tab !== null && tab.internal !== null ? (
          <InternalPage
            page={tab.internal}
            bridge={bridge}
            tab={tab}
            place={place}
            command={command}
            bookmarks={bookmarks}
            onSignIns={onSignIns}
          />
        ) : tab === null || tab.url === "" ? (
          <NewTab
            bridge={bridge}
            tab={tab}
            place={place}
            command={command}
            addressRef={addressRef}
            bookmarks={bookmarks}
          />
        ) : tab.failed !== null ? (
          <Failed url={tab.failed.url} onRetry={() => command({ _tag: "reload", tab: tab.ref })} />
        ) : (
          <>
            {hidden && still !== null && (
              <img
                src={still}
                alt=""
                draggable={false}
                className="absolute inset-0 size-full object-cover object-top-left"
              />
            )}
            {tab.held && (
              // No live region here: the area must hold none for `useCovered` to see a dialog over it.
              <p className="absolute inset-x-0 top-3 mx-auto w-fit max-w-[calc(100%-2rem)] rounded-full bg-foreground px-3 py-1.5 text-center text-xs text-background shadow-raised">
                {t("desktopBrowser.held")}
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** How many sites a new tab offers. */
const TILES = 8;

/**
 * A new tab: the address waits in the bar, and below sit the bookmarks bar's
 * pages, then the sites used most.
 */
function NewTab({
  bridge,
  tab,
  place,
  command,
  addressRef,
  bookmarks,
}: {
  readonly bridge: DesktopBrowserBridge;
  readonly tab: DesktopBrowserTab | null;
  readonly place: BrowserPlace;
  readonly command: (command: DesktopBrowserCommand) => void;
  readonly addressRef: RefObject<HTMLInputElement | null>;
  readonly bookmarks: DesktopBookmarks | null;
}) {
  const { t } = useI18n();
  const [visited, setVisited] = useState<ReadonlyArray<BrowserSuggestion>>([]);
  useEffect(() => {
    void bridge.suggest("").then(setVisited);
  }, [bridge]);
  const bookmarked = (
    bookmarks === null ? [] : childrenOf(bookmarks.library, BOOKMARKS_BAR)
  ).flatMap((bookmark) =>
    // A bookmark keeps no icon: its tile shows the site's letter.
    bookmark._tag === "link" ? [{ url: bookmark.url, title: bookmark.title, icon: null }] : [],
  );
  const kept = new Set(bookmarked.map((site) => site.url));
  const sites = [
    ...bookmarked,
    ...visited.flatMap((site) =>
      site._tag === "visited" && !kept.has(site.url)
        ? [{ url: site.url, title: site.title, icon: site.icon }]
        : [],
    ),
  ].slice(0, TILES);
  const go = (url: string) =>
    tab === null
      ? command({ _tag: "open", input: url, private: false, place })
      : command({ _tag: "go", tab: tab.ref, input: url });
  return (
    <div className="flex h-full flex-col items-center justify-center gap-6 p-6">
      <button
        type="button"
        className="h-10 w-full max-w-md rounded-full bg-muted px-4 text-start text-sm text-muted-foreground"
        onClick={() => addressRef.current?.focus()}
      >
        {t("desktopBrowser.address")}
      </button>
      {tab?.private === true ? (
        <p className="max-w-sm text-center text-sm text-muted-foreground">
          {t("desktopBrowser.privateHint")}
        </p>
      ) : (
        <ul className="grid max-w-md grid-cols-4 gap-3">
          {sites.map((site) => (
            <li key={site.url}>
              <button
                type="button"
                onClick={() => go(site.url)}
                className="pressable flex w-20 flex-col items-center gap-1.5 rounded-lg p-2 text-xs hover:bg-muted"
              >
                <SiteTile
                  url={site.url}
                  title={site.title}
                  icon={site.icon}
                  className="size-10 rounded-xl text-base"
                />
                <span className="w-full truncate text-center">
                  {site.title || siteOf(site.url)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A page that did not open, in everyday words. */
function Failed({ url, onRetry }: { readonly url: string; readonly onRetry: () => void }) {
  const { t } = useI18n();
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
      <h2 className="text-lg font-semibold">
        {t("desktopBrowser.failed.title", { site: siteOf(url) || url })}
      </h2>
      <p className="max-w-sm text-sm text-muted-foreground">{t("desktopBrowser.failed.body")}</p>
      <Button onClick={onRetry}>{t("desktopBrowser.failed.retry")}</Button>
    </div>
  );
}
