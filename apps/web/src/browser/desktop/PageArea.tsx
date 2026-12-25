// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type BrowserSuggestion,
  DEVTOOLS_MIN,
  type DesktopBrowserCommand,
  type DesktopBrowserTab,
  type DevToolsSize,
} from "@j3-bots/desktop-bridge";
import type { KeyWith } from "@j3-bots/i18n";
import {
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useI18n } from "../../app/context";
import { Button } from "../../components/ui/button";
import { useCovered } from "../../lib/covered";
import type { DesktopBrowserBridge } from "../../live/desktop";
import type { DesktopExtensionsBridge } from "../../live/desktopExtensions";
import { BOOKMARKS_BAR } from "@j3-bots/contracts";
import { childrenOf, type DesktopBookmarks } from "./bookmarks/library";
import { InternalPage } from "./internal/InternalPage";
import { useArmed } from "./permissions/arming";
import { type FailedCause, failedCause, hostOf } from "./loading";
import { cn } from "../../lib/cn";
import { droppedInput, opensDropped } from "./drop";
import { SiteTile } from "./SiteTile";
import { STILL_LINGERS_MS, useLingering } from "./lingering";
import { useStillOf } from "./state";
import { EyeOffIcon } from "lucide-react";
import { Icon } from "../../components/ui/icon";

// Where the tab in front is drawn. The page itself is the app's view, laid
// over this area by the main process; the area tells it where it is. What
// the app draws instead: a new tab's start, with the bookmarks bar's pages
// and the sites used most, the app's own pages (the bookmarks, the
// history), a page that failed to open, and
// a still picture of the page while something of the window lies over it:
// the browser's own menus and lists, which `covered` tells, or any of the
// app's dialogs, which leave the area hidden from assistive technology; and
// while a bot types a saved login into it, which the address bar says.
// The page's developer tools, docked, take a side of the area, as Chrome's:
// the main process lays their view there too, and the edge between them
// moves with the pointer or the arrow keys.

/** How far an arrow key moves the developer tools' edge. */
const EDGE_STEP = 16;

/**
 * Which way `key` moves the edge of tools docked at `dock`: towards the page
 * grows them (`1`), away shrinks them (`-1`); `0` for any other key.
 */
const stepOf = (dock: "right" | "bottom" | "left", key: string) => {
  const [grow, shrink] =
    dock === "bottom"
      ? ["ArrowUp", "ArrowDown"]
      : dock === "right"
        ? ["ArrowLeft", "ArrowRight"]
        : ["ArrowRight", "ArrowLeft"];
  return key === grow ? 1 : key === shrink ? -1 : 0;
};

/** An element's box, in the page's CSS pixels; `null` for none, or one with no area. */
const boxOf = (element: HTMLElement | null) => {
  if (element === null) return null;
  const { left, top, width, height } = element.getBoundingClientRect();
  return width > 0 && height > 0 ? { x: left, y: top, width, height } : null;
};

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
  devToolsSize,
}: {
  readonly bridge: DesktopBrowserBridge;
  readonly extensions: DesktopExtensionsBridge;
  readonly tab: DesktopBrowserTab | null;
  readonly covered: boolean;
  /** Above the page, which moves down for it: the offers to save a login or an address, a passkey's ask, a site's sign-in. */
  readonly strip?: ReactNode;
  readonly command: (command: DesktopBrowserCommand) => void;
  readonly bookmarks: DesktopBookmarks | null;
  readonly onSignIns?: (() => void) | undefined;
  /** Hears the element the page lies in, for what fills it over the page, as the print preview, and the bubbles in its corners. */
  readonly onArea?: ((area: HTMLElement | null) => void) | undefined;
  /** The docked developer tools' size, as the person left it. */
  readonly devToolsSize: DevToolsSize | null;
}) {
  const { t } = useI18n();
  const [area, setArea] = useState<HTMLDivElement | null>(null);
  useEffect(() => onArea?.(area), [onArea, area]);
  const [toolsArea, setToolsArea] = useState<HTMLDivElement | null>(null);
  const underDialog = useCovered(area);
  const hidden = covered || underDialog || tab?.held === true;
  const stillShown = useLingering(hidden, STILL_LINGERS_MS);
  const still = useStillOf(bridge, tab);
  const ref = tab?.ref ?? null;
  // The page drawn as the tab's own view, which its docked developer tools lie beside.
  const page = tab !== null && tab.internal === null && tab.url !== "" && tab.failed === null;
  const dock =
    page && devToolsSize !== null && tab.devTools !== null && tab.devTools !== "undocked"
      ? tab.devTools
      : null;
  const kept =
    devToolsSize === null ? 0 : dock === "bottom" ? devToolsSize.height : devToolsSize.width;
  // The size the person moves the edge to: while they drag it (`held`), and once let go, until
  // the app keeps it.
  const [moved, setMoved] = useState<{ readonly size: number; readonly held: boolean } | null>(
    null,
  );
  const [keptWas, setKeptWas] = useState(kept);
  if (keptWas !== kept) {
    setKeptWas(kept);
    if (moved !== null && !moved.held) setMoved(null);
  }
  const size = moved?.size ?? kept;

  useLayoutEffect(() => {
    const element = area;
    if (element === null) return;
    let last = "";
    const report = () => {
      const bounds = boxOf(element);
      const devTools = boxOf(toolsArea);
      const placement = { bounds, devTools, covered: hidden, tab: ref };
      const said = JSON.stringify(placement);
      if (said === last) return;
      last = said;
      bridge.place(placement);
    };
    report();
    const observer = new ResizeObserver(report);
    observer.observe(element);
    if (toolsArea !== null) observer.observe(toolsArea);
    window.addEventListener("resize", report);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", report);
    };
  }, [bridge, area, toolsArea, hidden, ref]);
  // Gone, the tab is drawn nowhere in this window.
  useEffect(
    () => () => bridge.place({ bounds: null, devTools: null, covered: false, tab: null }),
    [bridge],
  );

  // The edge between the page and its tools: dragged, or moved with the arrow keys.
  const split = useRef<HTMLDivElement>(null);
  /** The tools' size for the pointer at (`x`, `y`), within what leaves the page its least. */
  const sizeAt = (x: number, y: number) => {
    const box = split.current?.getBoundingClientRect();
    if (box === undefined || dock === null) return size;
    const most = (dock === "bottom" ? box.height : box.width) - DEVTOOLS_MIN;
    const wanted =
      dock === "bottom" ? box.bottom - y : dock === "right" ? box.right - x : x - box.left;
    return Math.round(Math.max(DEVTOOLS_MIN, Math.min(most, wanted)));
  };
  const keep = (to: number) => {
    if (devToolsSize === null || dock === null || to === kept) {
      setMoved(null);
      return;
    }
    setMoved({ size: to, held: false });
    command({
      _tag: "devToolsSize",
      size: dock === "bottom" ? { ...devToolsSize, height: to } : { ...devToolsSize, width: to },
    });
  };
  const edge =
    dock === null ? null : (
      <div
        role="separator"
        tabIndex={0}
        aria-orientation={dock === "bottom" ? "horizontal" : "vertical"}
        aria-label={t("desktopBrowser.devTools.edge")}
        aria-valuenow={size}
        aria-valuemin={DEVTOOLS_MIN}
        className={cn(
          "relative shrink-0 bg-background outline-none after:absolute after:bg-border focus-visible:after:bg-ring",
          dock === "bottom"
            ? "h-1 cursor-row-resize after:inset-x-0 after:top-1/2 after:h-px"
            : "w-1 cursor-col-resize after:inset-y-0 after:left-1/2 after:w-px",
        )}
        onPointerDown={(event: PointerEvent<HTMLDivElement>) => {
          if (event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          setMoved({ size: sizeAt(event.clientX, event.clientY), held: true });
        }}
        onPointerMove={(event: PointerEvent<HTMLDivElement>) => {
          if (moved?.held !== true) return;
          setMoved({ size: sizeAt(event.clientX, event.clientY), held: true });
        }}
        onLostPointerCapture={() => {
          if (moved?.held === true) keep(moved.size);
        }}
        onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
          const by = stepOf(dock, event.key);
          if (by === 0) return;
          event.preventDefault();
          const box = split.current?.getBoundingClientRect();
          if (box === undefined) return;
          const most = (dock === "bottom" ? box.height : box.width) - DEVTOOLS_MIN;
          keep(Math.max(DEVTOOLS_MIN, Math.min(most, size + by * EDGE_STEP)));
        }}
      />
    );

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      {strip}
      <div
        ref={split}
        // The sides are the screen's, as Chrome's: the tools on the right stay on the right in a
        // language written right to left.
        className={cn(
          "flex min-h-0 flex-1",
          dock === "bottom"
            ? "flex-col"
            : dock === "left"
              ? "flex-row-reverse rtl:flex-row"
              : "flex-row rtl:flex-row-reverse",
        )}
      >
        <div
          ref={setArea}
          className="relative min-h-0 min-w-0 flex-1"
          style={
            dock === null
              ? undefined
              : dock === "bottom"
                ? { minHeight: DEVTOOLS_MIN }
                : { minWidth: DEVTOOLS_MIN }
          }
        >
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
          ) : tab !== null && tab.crashed ? (
            <Crashed tab={tab} command={command} />
          ) : tab === null || tab.url === "" ? (
            <NewTab bridge={bridge} tab={tab} command={command} bookmarks={bookmarks} />
          ) : tab.failed !== null ? (
            <Failed key={tab.failed.url} tab={tab} failed={tab.failed} command={command} />
          ) : (
            // Under the view once it is back, until its first frame is drawn.
            stillShown &&
            still !== null && (
              <img
                src={still.image}
                alt=""
                draggable={false}
                className="absolute inset-0 size-full object-cover object-top-left"
              />
            )
          )}
        </div>
        {edge}
        {dock !== null && (
          <div
            ref={setToolsArea}
            className="relative min-h-0 min-w-0 shrink"
            style={
              dock === "bottom"
                ? { flexBasis: size, minHeight: DEVTOOLS_MIN }
                : { flexBasis: size, minWidth: DEVTOOLS_MIN }
            }
          >
            {stillShown && still?.devTools !== undefined && (
              <img
                src={still.devTools}
                alt=""
                draggable={false}
                className="absolute inset-0 size-full object-cover object-top-left"
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** How many sites a new tab offers. */
const TILES = 8;

/**
 * A new tab: the address waits in the bar above, and here sit the bookmarks bar's
 * pages, then the sites used most. A private window's says what it keeps and
 * what it does not (decision 0169), and lists no site.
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
      ? command({ _tag: "open", input: url })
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
        <div className="flex max-w-md flex-col gap-3 text-sm text-muted-foreground">
          <Icon icon={EyeOffIcon} size="2xl" className="text-foreground" />
          <h1 className="text-lg font-medium text-foreground">
            {t("desktopBrowser.privatePage.title")}
          </h1>
          <p>{t("desktopBrowser.privatePage.forgets")}</p>
          <p>{t("desktopBrowser.privatePage.seen")}</p>
        </div>
      ) : (
        <ul className="grid max-w-lg grid-cols-4 gap-2">
          {sites.map((site) => (
            <li key={site.url}>
              <button
                type="button"
                onClick={() => go(site.url)}
                title={site.title || site.url}
                className="ink flex w-24 flex-col items-center gap-1.5 rounded-lg p-2 text-xs hover:bg-muted"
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
  unsecured: "desktopBrowser.loading.unsecured.title",
  certificate: "desktopBrowser.loading.certificate.title",
  notFound: "desktopBrowser.loading.notFound.title",
  refused: "desktopBrowser.loading.refused.title",
  timedOut: "desktopBrowser.loading.timedOut.title",
  interrupted: "desktopBrowser.loading.interrupted.title",
  insecure: "desktopBrowser.loading.insecure.title",
  other: "desktopBrowser.loading.other.title",
};

const FAILED_BODY: Record<FailedCause, KeyWith> = {
  unsecured: "desktopBrowser.loading.unsecured.body",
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
 * A tab whose page crashed, as Chrome draws one: what happened, in everyday
 * words, and Reload, which opens the page again in a process of its own.
 */
function Crashed({
  tab,
  command,
}: {
  readonly tab: DesktopBrowserTab;
  readonly command: (command: DesktopBrowserCommand) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
      <h2 className="max-w-md text-lg font-semibold text-balance">
        {t("desktopBrowser.crashed.title")}
      </h2>
      <p className="max-w-sm text-sm text-pretty text-muted-foreground">
        {t("desktopBrowser.crashed.body")}
      </p>
      <Button autoFocus onClick={() => command({ _tag: "reload", tab: tab.ref })}>
        {t("desktopBrowser.crashed.reload")}
      </Button>
    </div>
  );
}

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
  const cause = failedCause(failed);
  const site = hostOf(failed.url) || failed.url;
  // The page before it chose when this came, and may have the person's next click ready for it.
  const armed = useArmed(`${tab.ref} ${failed.url}`);
  const error = (
    <p className="font-mono break-all">
      {failed.error} ({failed.code})
      <br />
      {failed.url}
    </p>
  );
  const leave = (
    <Button
      variant="primary"
      onClick={() =>
        // A tab opened at the site has nowhere to go back to: it closes.
        command(tab.canGoBack ? { _tag: "back", tab: tab.ref } : { _tag: "close", tab: tab.ref })
      }
    >
      {t(
        cause === "unsecured"
          ? "desktopBrowser.loading.unsecured.back"
          : "desktopBrowser.loading.backToSafety",
      )}
    </Button>
  );
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
      <h2 className="max-w-md text-lg font-semibold text-balance">
        {cause === "offline"
          ? t("desktopBrowser.loading.offline.title")
          : t(FAILED_TITLE[cause], { site })}
      </h2>
      <p className="max-w-sm text-sm text-pretty text-muted-foreground">{t(FAILED_BODY[cause])}</p>
      {cause === "unsecured" ? (
        <div className="flex flex-wrap justify-center gap-2">
          <Button
            variant="ghost-muted"
            disabled={!armed}
            onClick={() => {
              command({
                _tag: "decideSite",
                origin: new URL(failed.url).origin,
                permission: "unsecured",
                decision: "allow",
                tab: tab.ref,
              });
              command({ _tag: "reload", tab: tab.ref });
            }}
          >
            {t("desktopBrowser.loading.unsecured.continue")}
          </Button>
          {leave}
        </div>
      ) : cause === "certificate" ? (
        <>
          <div className="flex flex-wrap justify-center gap-2">
            <Button variant="ghost-muted" onClick={() => setAdvanced((open) => !open)}>
              {advanced
                ? t("desktopBrowser.loading.certificate.hideAdvanced")
                : t("desktopBrowser.loading.certificate.advanced")}
            </Button>
            {leave}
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
            <summary className="ink mx-auto w-fit cursor-default rounded-full px-2 py-1 hover:bg-muted hover:text-foreground">
              {t("desktopBrowser.loading.details")}
            </summary>
            <div className="mt-2">{error}</div>
          </details>
        </>
      )}
    </div>
  );
}
