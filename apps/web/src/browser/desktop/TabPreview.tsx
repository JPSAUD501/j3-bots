// SPDX-License-Identifier: AGPL-3.0-or-later
import { siteOf } from "@j3-bots/client-runtime/presentation";
import type { BrowserInternalPage, DesktopBrowserTab } from "@j3-bots/desktop-bridge";
import {
  ArrowDownToLineIcon,
  EyeOffIcon,
  HistoryIcon,
  type LucideIcon,
  PlusIcon,
  PuzzleIcon,
  SearchIcon,
  SlidersHorizontalIcon,
  StarIcon,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { DesktopBrowserBridge } from "../../live/desktop";
import { SiteTile } from "./SiteTile";
import { usePageNamer } from "./internal/InternalPage";
import { tabName } from "./state";
import { Icon } from "../../components/ui/icon";

// What a tab holds, shown as the pointer rests on it: its whole title, its
// site with the port, who is on it and what they do, and the page as it
// last looked. The tab in front shows no picture: its page is right there.
// The app's own pages, and a new tab, are drawn by the window, not by a
// page: their mark stands for the picture.

const WIDTH = 240;

/** The mark of each of the app's own pages, and of a new tab, in place of a picture. */
const PAGE_MARKS: Readonly<Record<BrowserInternalPage | "newTab", LucideIcon>> = {
  bookmarks: StarIcon,
  history: HistoryIcon,
  downloads: ArrowDownToLineIcon,
  sites: SlidersHorizontalIcon,
  extensions: PuzzleIcon,
  search: SearchIcon,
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
  line,
}: {
  readonly bridge: DesktopBrowserBridge;
  readonly tab: DesktopBrowserTab;
  readonly inFront: boolean;
  /** The tab's box on the screen, which the card hangs from. */
  readonly anchor: DOMRect;
  /** Who is on the tab and what they do. */
  readonly line: ReactNode;
}) {
  const named = usePageNamer();
  const [picture, setPicture] = useState<{ readonly tab: string; readonly image: string } | null>(
    null,
  );
  // The app draws the page: no picture of a site's is ever of it.
  const drawnByApp = tab.url === "";
  useEffect(() => {
    if (inFront || drawnByApp) return;
    let live = true;
    void bridge.preview(tab.ref).then((image) => {
      if (live && image !== null) setPicture({ tab: tab.ref, image });
    });
    return () => {
      live = false;
    };
  }, [bridge, tab.ref, inFront, drawnByApp]);
  const image = !inFront && !drawnByApp && picture?.tab === tab.ref ? picture.image : null;
  // A tab on its way to its first page, or that failed to reach it, is no new tab: it has neither.
  const Mark = !drawnByApp
    ? null
    : tab.internal !== null
      ? PAGE_MARKS[tab.internal]
      : tab.pending === null && tab.failed === null
        ? PAGE_MARKS.newTab
        : null;
  const site = hostOf(tab.url);
  const left = Math.min(Math.max(EDGE, anchor.left), window.innerWidth - WIDTH - EDGE);
  return createPortal(
    <div
      aria-hidden
      style={{ left, top: anchor.bottom + 6, width: WIDTH }}
      className="pointer-events-none fixed z-50 overflow-hidden rounded-lg border border-border bg-surface text-sm text-foreground shadow-overlay origin-top motion-safe:animate-[tab-preview-in_var(--duration-soft)_var(--ease-soft)_backwards]"
    >
      <div className="flex flex-col gap-1 p-2.5">
        <p className="line-clamp-2 font-medium break-words">{tabName(tab, named)}</p>
        {site !== "" && (
          <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <SiteTile url={tab.url} title={tab.title} icon={tab.icon} className="size-4 rounded" />
            <span className="truncate">{site}</span>
            {tab.private && <Icon icon={EyeOffIcon} size="sm" />}
          </p>
        )}
        {line !== null && line !== undefined && <div className="flex min-w-0 text-xs">{line}</div>}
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
    </div>,
    document.body,
  );
}
