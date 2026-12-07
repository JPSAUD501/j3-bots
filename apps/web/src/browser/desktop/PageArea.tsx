// SPDX-License-Identifier: AGPL-3.0-or-later
import type {
  BrowserSuggestion,
  DesktopBrowserCommand,
  DesktopBrowserTab,
} from "@j3-bots/desktop-bridge";
import type { KeyWith } from "@j3-bots/i18n";
import { type ReactNode, useEffect, useLayoutEffect, useState } from "react";
import { useI18n } from "../../app/context";
import { Button } from "../../components/ui/button";
import { useCovered } from "../../lib/covered";
import type { DesktopBrowserBridge } from "../../live/desktop";
import type { DesktopExtensionsBridge } from "../../live/desktopExtensions";
import { BOOKMARKS_BAR } from "@j3-bots/contracts";
import { childrenOf, type DesktopBookmarks } from "./bookmarks/library";
import { InternalPage } from "./internal/InternalPage";
import { type FailedCause, failedCause, hostOf } from "./loading";
import { cn } from "../../lib/cn";
import { droppedInput, opensDropped } from "./drop";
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

/** How long the still stays under the view once the view is back, while the view's first frame comes. */
const STILL_LINGERS_MS = 250;

/** True while `hidden` is, and for a moment after it ends. */
function useLingering(hidden: boolean, ms: number): boolean {
  const [was, setWas] = useState(hidden);
  const [lingering, setLingering] = useState(false);
  if (was !== hidden) {
    setWas(hidden);
    setLingering(!hidden);
  }
  useEffect(() => {
    if (!lingering) return;
    const timer = setTimeout(() => setLingering(false), ms);
    return () => clearTimeout(timer);
  }, [lingering, ms]);
  return hidden || lingering;
}

export function PageArea({
  bridge,
  extensions,
  tab,
  covered,
  strip,
  command,
  bookmarks,
  onSignIns,
  onArea,
}: {
  readonly bridge: DesktopBrowserBridge;
  readonly extensions: DesktopExtensionsBridge;
  readonly tab: DesktopBrowserTab | null;
  readonly covered: boolean;
  /** Above the page, which moves down for it: finding in the page, and the prompts about it. */
  readonly strip?: ReactNode;
  readonly command: (command: DesktopBrowserCommand) => void;
  readonly bookmarks: DesktopBookmarks | null;
  readonly onSignIns?: (() => void) | undefined;
  /** Hears the element the page lies in, for what fills it over the page, as the print preview. */
  readonly onArea?: ((area: HTMLElement | null) => void) | undefined;
}) {
  const { t } = useI18n();
  const [area, setArea] = useState<HTMLDivElement | null>(null);
  useEffect(() => onArea?.(area), [onArea, area]);
  const underDialog = useCovered(area);
  const hidden = covered || underDialog || tab?.held === true;
  const stillShown = useLingering(hidden, STILL_LINGERS_MS);
  const still = useStillOf(bridge, tab);
  const ref = tab?.ref ?? null;

  useLayoutEffect(() => {
    const element = area;
    if (element === null) return;
    let last = "";
    const report = () => {
      const { left, top, width, height } = element.getBoundingClientRect();
      const placement = {
        bounds: width > 0 && height > 0 ? { x: left, y: top, width, height } : null,
        covered: hidden,
        tab: ref,
      };
      const said = `${left} ${top} ${width} ${height} ${hidden} ${ref}`;
      if (said === last) return;
      last = said;
      bridge.place(placement);
    };
    report();
    const observer = new ResizeObserver(report);
    observer.observe(element);
    window.addEventListener("resize", report);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", report);
    };
  }, [bridge, area, hidden, ref]);
  // Gone, the tab is drawn nowhere in this window.
  useEffect(() => () => bridge.place({ bounds: null, covered: false, tab: null }), [bridge]);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col bg-background">
      {strip}
      <div ref={setArea} className="relative min-h-0 flex-1">
        {tab !== null && tab.internal !== null ? (
          <InternalPage
            page={tab.internal}
            bridge={bridge}
            extensions={extensions}
            tab={tab}
            command={command}
            bookmarks={bookmarks}
            onSignIns={onSignIns}
          />
        ) : tab === null || tab.url === "" ? (
          <NewTab bridge={bridge} tab={tab} command={command} bookmarks={bookmarks} />
        ) : tab.failed !== null ? (
          <Failed key={tab.failed.url} tab={tab} failed={tab.failed} command={command} />
        ) : (
          <>
            {/* Under the view once it is back, until its first frame is drawn. */}
            {stillShown && still !== null && (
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
 * A new tab: the address waits in the bar above, and here sit the bookmarks bar's
 * pages, then the sites used most.
 */
function NewTab({
  bridge,
  tab,
  command,
  bookmarks,
}: {
  readonly bridge: DesktopBrowserBridge;
  readonly tab: DesktopBrowserTab | null;
  readonly command: (command: DesktopBrowserCommand) => void;
  readonly bookmarks: DesktopBookmarks | null;
}) {
  const { t } = useI18n();
  const [visited, setVisited] = useState<ReadonlyArray<BrowserSuggestion>>([]);
  useEffect(() => {
    void bridge
      .suggest({
        text: "",
        complete: false,
        on: null,
        keyword: null,
        bookmarks: [],
        searches: false,
      })
      .then(setVisited);
  }, [bridge]);
  const bookmarked = (
    bookmarks === null ? [] : childrenOf(bookmarks.library, BOOKMARKS_BAR)
  ).flatMap((bookmark) =>
    // A bookmark keeps no icon: its tile shows the site's letter.
    // The person named a bookmark; a site visited is named by the site, its last page's title the hint.
    bookmark._tag === "link"
      ? [
          {
            url: bookmark.url,
            title: bookmark.title,
            name: bookmark.title || hostOf(bookmark.url),
            icon: null,
          },
        ]
      : [],
  );
  const kept = new Set(bookmarked.map((site) => site.url));
  const sites = [
    ...bookmarked,
    ...visited.flatMap((site) =>
      site._tag === "visited" && !kept.has(site.url)
        ? [
            {
              url: site.url,
              title: site.title,
              name: hostOf(site.url) || site.title,
              icon: site.icon,
            },
          ]
        : [],
    ),
  ].slice(0, TILES);
  const go = (url: string) =>
    tab === null
      ? command({ _tag: "open", input: url, private: false })
      : command({ _tag: "go", tab: tab.ref, input: url });
  // A link or text dropped here opens in this tab, as if typed in its address.
  const [dropping, setDropping] = useState(false);
  return (
    <div
      className={cn(
        "flex h-full flex-col items-center justify-center p-6",
        dropping && "rounded-xl outline-2 -outline-offset-8 outline-accent outline-dashed",
      )}
      onDragOver={(event) => {
        if (!opensDropped(event.dataTransfer.types)) return;
        event.preventDefault();
        setDropping(true);
      }}
      onDragLeave={(event) => {
        const into = event.relatedTarget;
        if (!(into instanceof Node && event.currentTarget.contains(into))) setDropping(false);
      }}
      onDrop={(event) => {
        setDropping(false);
        if (!opensDropped(event.dataTransfer.types)) return;
        event.preventDefault();
        const input = droppedInput(event.dataTransfer);
        if (input !== null) go(input);
      }}
    >
      {tab?.private === true ? (
        <p className="max-w-sm text-center text-sm text-muted-foreground">
          {t("desktopBrowser.privateHint")}
        </p>
      ) : (
        <ul className="grid max-w-lg grid-cols-4 gap-2">
          {sites.map((site) => (
            <li key={site.url}>
              <button
                type="button"
                onClick={() => go(site.url)}
                title={site.title || site.url}
                className="pressable flex w-24 flex-col items-center gap-1.5 rounded-lg p-2 text-xs hover:bg-muted"
              >
                <SiteTile
                  url={site.url}
                  title={site.title}
                  icon={site.icon}
                  className="size-10 rounded-xl text-base"
                />
                <span className="w-full truncate text-center">{site.name}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** What each cause says: its title names the site, but for a computer with no internet. */
const FAILED_TITLE: Record<Exclude<FailedCause, "offline">, KeyWith<"site">> = {
  certificate: "desktopBrowser.loading.certificate.title",
  notFound: "desktopBrowser.loading.notFound.title",
  refused: "desktopBrowser.loading.refused.title",
  timedOut: "desktopBrowser.loading.timedOut.title",
  interrupted: "desktopBrowser.loading.interrupted.title",
  insecure: "desktopBrowser.loading.insecure.title",
  other: "desktopBrowser.loading.other.title",
};

const FAILED_BODY: Record<FailedCause, KeyWith> = {
  certificate: "desktopBrowser.loading.certificate.body",
  notFound: "desktopBrowser.loading.notFound.body",
  refused: "desktopBrowser.loading.refused.body",
  timedOut: "desktopBrowser.loading.timedOut.body",
  offline: "desktopBrowser.loading.offline.body",
  interrupted: "desktopBrowser.loading.interrupted.body",
  insecure: "desktopBrowser.loading.insecure.body",
  other: "desktopBrowser.loading.other.body",
};

/**
 * A page that did not open, in everyday words for its cause, with Chromium's
 * own error for whoever wants it. A site whose certificate this browser
 * cannot trust offers the way back first and, under Advanced, a way past it,
 * as Chrome's does: not for a site that uses HSTS, nor while a bot is on the
 * tab.
 */
function Failed({
  tab,
  failed,
  command,
}: {
  readonly tab: DesktopBrowserTab;
  readonly failed: NonNullable<DesktopBrowserTab["failed"]>;
  readonly command: (command: DesktopBrowserCommand) => void;
}) {
  const { t } = useI18n();
  const [advanced, setAdvanced] = useState(false);
  const cause = failedCause(failed.code);
  const site = hostOf(failed.url) || failed.url;
  const error = (
    <p className="font-mono break-all">
      {failed.error} ({failed.code})
      <br />
      {failed.url}
    </p>
  );
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
      <h2 className="max-w-md text-lg font-semibold text-balance">
        {cause === "offline"
          ? t("desktopBrowser.loading.offline.title")
          : t(FAILED_TITLE[cause], { site })}
      </h2>
      <p className="max-w-sm text-sm text-pretty text-muted-foreground">{t(FAILED_BODY[cause])}</p>
      {cause === "certificate" ? (
        <>
          <div className="flex flex-wrap justify-center gap-2">
            <Button variant="ghost-muted" onClick={() => setAdvanced((open) => !open)}>
              {advanced
                ? t("desktopBrowser.loading.certificate.hideAdvanced")
                : t("desktopBrowser.loading.certificate.advanced")}
            </Button>
            <Button
              variant="primary"
              onClick={() =>
                // A tab opened at the site has nowhere to go back to: it closes.
                command(
                  tab.canGoBack ? { _tag: "back", tab: tab.ref } : { _tag: "close", tab: tab.ref },
                )
              }
            >
              {t("desktopBrowser.loading.backToSafety")}
            </Button>
          </div>
          {advanced && (
            <div className="mt-2 flex max-w-sm flex-col gap-2 text-left text-xs text-muted-foreground">
              <p className="text-pretty">
                {t("desktopBrowser.loading.certificate.advancedBody", { site })}
              </p>
              {error}
              {failed.proceed === "offered" ? (
                <button
                  type="button"
                  className="w-fit cursor-default text-left text-foreground underline underline-offset-2 hover:decoration-2"
                  onClick={() => command({ _tag: "proceedUnsafe", tab: tab.ref })}
                >
                  {t("desktopBrowser.loading.certificate.proceed", { site })}
                </button>
              ) : failed.proceed === "hsts" ? (
                <p className="text-pretty">
                  {t("desktopBrowser.loading.certificate.hsts", { site })}
                </p>
              ) : failed.proceed === "botOn" ? (
                <p className="text-pretty">{t("desktopBrowser.loading.certificate.botOn")}</p>
              ) : null}
            </div>
          )}
        </>
      ) : (
        <>
          <Button onClick={() => command({ _tag: "reload", tab: tab.ref })}>
            {t("desktopBrowser.loading.retry")}
          </Button>
          <details className="group mt-2 max-w-sm text-xs text-muted-foreground">
            <summary className="pressable mx-auto w-fit cursor-default rounded-full px-2 py-1 hover:bg-muted hover:text-foreground">
              {t("desktopBrowser.loading.details")}
            </summary>
            <div className="mt-2">{error}</div>
          </details>
        </>
      )}
    </div>
  );
}
