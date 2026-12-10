// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserTabIcon } from "@j3-bots/contracts";
import type { BrowserInternalPage } from "@j3-bots/desktop-bridge";
import {
  ArrowDownToLineIcon,
  HistoryIcon,
  LayoutGridIcon,
  type LucideIcon,
  PlusIcon,
  PuzzleIcon,
  SearchIcon,
  SlidersHorizontalIcon,
  StarIcon,
} from "lucide-react";
import { Icon } from "../../components/ui/icon";
import { SiteTile } from "./SiteTile";

/** The mark of each of the app's own pages, and of a new tab, which no site gives an icon. */
export const PAGE_MARKS: Readonly<Record<BrowserInternalPage | "newTab", LucideIcon>> = {
  bookmarks: StarIcon,
  history: HistoryIcon,
  downloads: ArrowDownToLineIcon,
  sites: SlidersHorizontalIcon,
  extensions: PuzzleIcon,
  search: SearchIcon,
  apps: LayoutGridIcon,
  newTab: PlusIcon,
};

/**
 * A tab's icon: on one of the app's own pages, that page's mark in the tab's
 * text color, as Chrome shows its own pages' (the puzzle piece on its
 * extensions page); else its site's (`SiteTile`).
 */
export function TabTile({
  url,
  title,
  icon,
  internal,
}: {
  readonly url: string;
  readonly title: string;
  readonly icon: BrowserTabIcon | null;
  readonly internal: BrowserInternalPage | null;
}) {
  if (internal === null) {
    return <SiteTile url={url} title={title} icon={icon} />;
  }
  return (
    <span aria-hidden className="flex size-5 shrink-0 items-center justify-center">
      <Icon icon={PAGE_MARKS[internal]} />
    </span>
  );
}
