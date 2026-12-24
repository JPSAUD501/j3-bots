// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type LitFace,
  NO_PAGE_USE,
  tabFaces,
  type TabLine,
  tabLine,
} from "@j3-bots/client-runtime/presentation";
import type { BrowserTabRef } from "@j3-bots/contracts";
import type { DesktopBrowserTab } from "@j3-bots/desktop-bridge";
import { useBots } from "../../../app/context";
import { BotAvatar } from "../../../components/avatar/BotAvatar";
import { cn } from "../../../lib/cn";
import { useBrowser, useBrowserHolds } from "../../context";
import { avatarStateOf } from "../../Faces";
import { useWaitingBots } from "../../waiting";
import { TabTile } from "../TabTile";
import { useTabsNow } from "./onTabs";

/** The bot a tab's badge shows, and how it is lit. */
export type TabFace = LitFace;

/** Who is on the desktop browser's tabs, as its strip and its address show them. */
export interface BarPresence {
  /** The bot most recently on the tab, for the badge on its icon; null while none is. */
  readonly face: (tab: BrowserTabRef) => TabFace | null;
  /** Every bot on the tab now, the most recent first, for its group's chip. */
  readonly faces: (tab: BrowserTabRef) => ReadonlyArray<TabFace>;
  /** The names of the bots on the tab, to find it by. */
  readonly names: (tab: BrowserTabRef) => ReadonlyArray<string>;
  /** Who the tab waits for, and what the person may do; null while no bot is on it or waits. */
  readonly hold: (tab: BrowserTabRef) => BarHold | null;
}

export interface BarHold {
  readonly line: TabLine;
  readonly onWait: () => void;
  readonly onGiveBack: () => void;
}

/** Who is on each tab, for the desktop browser's strip and its address. */
export function useBarPresence(): BarPresence {
  const { tabs, now } = useTabsNow();
  const { source } = useBrowser();
  const holds = useBrowserHolds();
  const waitsForPerson = useWaitingBots();
  const bots = useBots();
  return {
    face: (ref) => {
      const tab = tabs.get(ref);
      return tab === undefined ? null : (tabFaces(tab, waitsForPerson)[0] ?? null);
    },
    faces: (ref) => {
      const tab = tabs.get(ref);
      return tab === undefined ? [] : tabFaces(tab, waitsForPerson);
    },
    names: (ref) =>
      (tabs.get(ref)?.onIt ?? []).flatMap((botId) => bots.get(botId)?.profile.name ?? []),
    hold: (ref) => {
      const tab = tabs.get(ref);
      if (!holds || tab === undefined) return null;
      const line = tabLine(tab, NO_PAGE_USE, now);
      if (tab.onIt.length === 0 && line._tag !== "waits-until-continue") return null;
      return {
        line,
        onWait: () => void source.holdBrowserTab(ref, true),
        onGiveBack: () => void source.holdBrowserTab(ref, false),
      };
    },
  };
}

/**
 * The badge on a tab's icon while a bot is on the tab: its face, 14 px, and
 * 10 px on a narrow tab drawn as its icon alone, lit as `tabFaces` says, in
 * a band of what the tab is drawn on (`--avatar-cutout`). The tab's own
 * words say who is on it, so it is hidden from assistive technology.
 */
export function TabBadge({
  face,
  narrow,
  className,
}: {
  readonly face: TabFace;
  readonly narrow: boolean;
  /** Where it sits on the icon. */
  readonly className?: string;
}) {
  const bot = useBots().get(face.botId);
  if (bot === undefined) return null;
  return (
    <span aria-hidden className={cn("absolute flex", className)}>
      <BotAvatar
        avatar={bot.profile.avatar}
        seed={bot.id}
        state={avatarStateOf[face.light]}
        size={narrow ? 10 : 14}
        still
        cutout
      />
    </span>
  );
}

/** A tab's icon in a list of tabs on a menu's surface, with the badge of the bot on it. */
export function ListedTabIcon({
  tab,
  face,
}: {
  readonly tab: DesktopBrowserTab;
  readonly face: TabFace | null;
}) {
  return (
    <span className="relative flex shrink-0">
      <TabTile url={tab.url} title={tab.title} icon={tab.icon} internal={tab.internal} />
      {face !== null && (
        <TabBadge
          face={face}
          narrow={false}
          className="-end-1.5 -bottom-1.5 [--avatar-cutout:var(--surface)]"
        />
      )}
    </span>
  );
}
