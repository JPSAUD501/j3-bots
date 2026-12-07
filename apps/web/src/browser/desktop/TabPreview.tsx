// SPDX-License-Identifier: AGPL-3.0-or-later
import { siteOf } from "@j3-bots/client-runtime/presentation";
import type { BrowserInternalPage, DesktopBrowserTab } from "@j3-bots/desktop-bridge";
import {
  ArrowDownToLineIcon,
  HistoryIcon,
  type LucideIcon,
  PlusIcon,
  LayoutGridIcon,
  PuzzleIcon,
  SearchIcon,
  SlidersHorizontalIcon,
  StarIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import { cn } from "../../lib/cn";
import { createPortal } from "react-dom";
import type { DesktopBrowserBridge } from "../../live/desktop";
import { SiteTile } from "./SiteTile";
import { usePageNamer } from "./internal/InternalPage";
import { tabName } from "./state";
import { Icon } from "../../components/ui/icon";

// What a tab holds, shown as the pointer rests on it: its whole title, its
// site with the port, and the page as it last looked. The tab in front shows
// no picture: its page is right there. The app's own pages, and a new tab,
// are drawn by the window, not by a page: their mark stands for the picture.
// It moves as Chrome's hover card does (decision 0172): it fades in, slides
// from tab to tab as the pointer runs along the strip, what it says
// crossfading as it goes, and fades out.

const WIDTH = 240;

/** The mark of each of the app's own pages, and of a new tab, in place of a picture. */
const PAGE_MARKS: Readonly<Record<BrowserInternalPage | "newTab", LucideIcon>> = {
  bookmarks: StarIcon,
  history: HistoryIcon,
  downloads: ArrowDownToLineIcon,
  sites: SlidersHorizontalIcon,
  extensions: PuzzleIcon,
  search: SearchIcon,
  apps: LayoutGridIcon,
  newTab: PlusIcon,
};
/** The space kept between the card and the window's edges. */
const EDGE = 8;

/** The site of `url` with its port, which matters to someone who runs a server of their own. */
const hostOf = (url: string) => {
  const site = siteOf(url);
  const port = URL.parse(url)?.port ?? "";
  return site === "" || port === "" ? site : `${site}:${port}`;
};

export function TabPreview({
  bridge,
  tab,
  inFront,
  anchor,
  fades,
  leaving,
}: {
  readonly bridge: DesktopBrowserBridge;
  readonly tab: DesktopBrowserTab;
  readonly inFront: boolean;
  /** The tab's box on the screen, which the card hangs from. */
  readonly anchor: DOMRect;
  /** It fades in as it first shows; shown again soon after it went, it is just there. */
  readonly fades: boolean;
  /** It fades out, to be gone once it has. */
  readonly leaving: boolean;
}) {
  // Each tab's picture, as the card fetched it, so what the card leaves keeps its own as it fades.
  const [pictures, setPictures] = useState<ReadonlyMap<string, string>>(new Map());
  const drawnByApp = tab.url === "";
  useEffect(() => {
    if (inFront || drawnByApp) return;
    let live = true;
    void bridge.preview(tab.ref).then((image) => {
      if (live && image !== null) setPictures((kept) => new Map(kept).set(tab.ref, image));
    });
    return () => {
      live = false;
    };
  }, [bridge, tab.ref, inFront, drawnByApp]);
  // What the card said for the tab it showed before, fading out as it slides to this one.
  const said: Said = { tab, inFront };
  const [seen, setSeen] = useState(said);
  const [before, setBefore] = useState<Said | null>(null);
  if (seen.tab !== tab || seen.inFront !== inFront) {
    if (seen.tab.ref !== tab.ref) setBefore(seen);
    setSeen(said);
  }
  const left = Math.min(Math.max(EDGE, anchor.left), window.innerWidth - WIDTH - EDGE);
  return createPortal(
    <div
      aria-hidden
      style={{ translate: `${left}px ${anchor.bottom + 6}px`, width: WIDTH }}
      className={cn(
        "tab-card pointer-events-none fixed top-0 left-0 z-50 overflow-hidden rounded-lg border border-border bg-surface text-sm text-foreground shadow-overlay",
        fades && "tab-card-fades",
        leaving && "tab-card-leaving",
      )}
    >
      <div key={tab.ref} className={cn(before !== null && "tab-card-after")}>
        <CardSays said={said} picture={pictures.get(tab.ref) ?? null} />
      </div>
      {before !== null && (
        <div
          key={before.tab.ref}
          className="tab-card-before absolute inset-x-0 top-0 bg-surface"
          onAnimationEnd={() => setBefore(null)}
        >
          <CardSays said={before} picture={pictures.get(before.tab.ref) ?? null} />
        </div>
      )}
    </div>,
    document.body,
  );
}

/** What the card says of a tab. */
interface Said {
  readonly tab: DesktopBrowserTab;
  readonly inFront: boolean;
}

function CardSays({ said, picture }: { readonly said: Said; readonly picture: string | null }) {
  const named = usePageNamer();
  const { tab, inFront } = said;
  // The app draws the page: no picture of a site's is ever of it.
  const drawnByApp = tab.url === "";
  const image = !inFront && !drawnByApp ? picture : null;
  // A tab on its way to its first page, or that failed to reach it, is no new tab: it has neither.
  const Mark = !drawnByApp
    ? null
    : tab.internal !== null
      ? PAGE_MARKS[tab.internal]
      : tab.pending === null && tab.failed === null
        ? PAGE_MARKS.newTab
        : null;
  const site = hostOf(tab.url);
  return (
    <>
      <div className="flex flex-col gap-1 p-2.5">
        <p className="line-clamp-2 font-medium break-words">{tabName(tab, named)}</p>
        {site !== "" && (
          <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <SiteTile url={tab.url} title={tab.title} icon={tab.icon} className="size-4 rounded" />
            <span className="truncate">{site}</span>
          </p>
        )}
      </div>
      {image !== null && (
        <img
          src={image}
          alt=""
          draggable={false}
          className="aspect-[16/10] w-full border-t border-border object-cover object-top"
        />
      )}
      {Mark !== null && !inFront && (
        <div className="flex aspect-[16/10] w-full items-center justify-center border-t border-border bg-muted text-muted-foreground">
          <Icon icon={Mark} size="2xl" />
        </div>
      )}
    </>
  );
}
