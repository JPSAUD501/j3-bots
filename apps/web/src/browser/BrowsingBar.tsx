// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type BotBrowsing,
  browsingBots,
  browsingTabs,
  siteOf,
  type TabInView,
  type ViewerTab,
} from "@j3-bots/client-runtime/presentation";
import { browsingLabel, type BrowsingPart, browsingWords } from "@j3-bots/client-runtime/wording";
import type { Bot, BotId, BrowserTabRef } from "@j3-bots/contracts";
import { XIcon } from "lucide-react";
import { useEffect } from "react";
import { useBots, useI18n } from "../app/context";
import { BotAvatar } from "../components/avatar/BotAvatar";
import { Button } from "../components/ui/button";
import { setBrowsingBarShown, useBrowsingBarShown } from "./browsingBarShown";
import { useViewerTabs } from "./context";
import { SiteTile } from "./desktop/SiteTile";
import { Icon } from "../components/ui/icon";

/** How many of the tabs' icons the bar shows before it stops at a count. */
const ICONS = 3;

export interface BrowsingBarProps {
  /** The bots of the conversation, in its order: the bar names those on a tab while their turn is under way. */
  readonly bots: ReadonlyArray<Bot>;
  /** Whether the person sees a bot's tab already: the bar leaves that bot out. */
  readonly inView: TabInView;
  /** Little room: the bar says only "In the browser", the site and its icons tell the rest. */
  readonly short: boolean;
  /** Opens the tab a bot is on. */
  readonly onSee: (botId: BotId, tab: BrowserTabRef) => void;
  /** Opens the browser at its tabs, from the tab a bot is on; null where it has no list of them. */
  readonly onTabs: ((botId: BotId, tab: BrowserTabRef) => void) | null;
  /** Fetches the browser's code ahead, once a bot is on a tab. */
  readonly preload: () => void;
}

/**
 * Over the composer while a bot of the conversation is on a tab and its
 * turn is under way, unless the person sees one of its tabs already: which bot,
 * the site, its tabs' icons, which open the tabs, and See, which opens the
 * tab. Closing it turns it off for every conversation on this device, with
 * no question; Settings turns it on again. Without it, the conversation's
 * header and the bot's card still open the tab.
 */
export function BrowsingBar(props: BrowsingBarProps) {
  const shown = useBrowsingBarShown();
  if (!shown || props.bots.length === 0) return null;
  return <Bar {...props} />;
}

function Bar({ bots, inView, short, onSee, onTabs, preload }: BrowsingBarProps) {
  const { tabs } = useViewerTabs(bots[0]?.id ?? null);
  const browsing = tabs === null ? [] : browsingBots(bots, tabs, inView);
  const any = browsing.length > 0;
  useEffect(() => {
    if (any) preload();
  }, [any, preload]);
  const [first] = browsing;
  if (first === undefined) return null;
  return (
    <BrowsingBarView
      browsing={browsing}
      short={short}
      onSee={() => onSee(first.botId, first.tab.ref)}
      onTabs={onTabs === null ? null : () => onTabs(first.botId, first.tab.ref)}
      onDismiss={() => setBrowsingBarShown(false)}
    />
  );
}

/** The bar as it shows `browsing`: also what the gallery shows. */
export function BrowsingBarView({
  browsing,
  short,
  onSee,
  onTabs,
  onDismiss,
}: {
  readonly browsing: ReadonlyArray<BotBrowsing>;
  readonly short: boolean;
  readonly onSee: () => void;
  readonly onTabs: (() => void) | null;
  readonly onDismiss: () => void;
}) {
  const i18n = useI18n();
  const { t, plural } = i18n;
  const bots = useBots();
  const [first] = browsing;
  if (first === undefined) return null;
  const nameOf = (botId: BotId) => bots.get(botId)?.profile.name ?? t("bot.unknown");
  const parts = browsingWords(
    browsing.map(({ botId }) => botId),
    nameOf,
    short,
    i18n,
  );
  const tabs = browsingTabs(browsing);
  const site = siteOf(first.tab.url) || t("browser.panel.newTab");
  const where = (
    <>
      <TabIcons tabs={tabs} />
      <span className="min-w-0 truncate">
        {tabs.length > 1 ? `${site} · ${plural("browser.bar.tabs", tabs.length)}` : site}
      </span>
    </>
  );
  return (
    <div
      role="group"
      data-slot="browsing-bar"
      aria-label={browsingLabel(parts)}
      className="pop-in mb-2 flex min-h-11 items-center gap-2 rounded-lg border border-border bg-surface ps-3 pe-1 text-sm shadow-raised"
    >
      <p className="min-w-0 shrink truncate font-medium">
        {parts.map((part) => (
          <Part key={part.at} part={part} />
        ))}
      </p>
      {onTabs === null ? (
        <span className="flex min-h-8 min-w-0 flex-1 items-center gap-1.5 px-1 text-muted-foreground">
          {where}
        </span>
      ) : (
        <button
          type="button"
          onClick={onTabs}
          aria-label={t("browser.bar.allTabs")}
          title={t("browser.bar.allTabs")}
          className="pressable flex min-h-8 min-w-0 flex-1 items-center gap-1.5 rounded-md px-1 text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-accent"
        >
          {where}
        </button>
      )}
      <Button
        size="sm"
        variant="secondary"
        onClick={onSee}
        aria-label={t("browser.bar.seeTab", { name: nameOf(first.botId), site })}
        className="shrink-0"
      >
        {t("browser.bar.see")}
      </Button>
      <Button
        size="icon-sm"
        variant="ghost-muted"
        onClick={onDismiss}
        aria-label={t("browser.bar.dismiss")}
        title={t("browser.bar.dismiss")}
        className="shrink-0"
      >
        <Icon icon={XIcon} />
      </Button>
    </div>
  );
}

function Part({ part }: { readonly part: BrowsingPart }) {
  return part._tag === "text" ? (
    part.text
  ) : (
    <Name botId={part.botId} name={part.name} face={part.face} />
  );
}

/** A bot's name, after its face where only the face tells it from another bot of the same name. */
function Name({
  botId,
  name,
  face,
}: {
  readonly botId: BotId;
  readonly name: string;
  readonly face: boolean;
}) {
  const bot = useBots().get(botId);
  return (
    <span>
      {face && bot !== undefined && (
        <BotAvatar
          avatar={bot.profile.avatar}
          seed={bot.id}
          state="idle"
          size={14}
          still
          className="me-1 inline-block align-[-2px]"
        />
      )}
      {name}
    </span>
  );
}

/** The first tabs' icons, overlapping, the tab the bot is on in front. */
function TabIcons({ tabs }: { readonly tabs: ReadonlyArray<ViewerTab> }) {
  return (
    <span aria-hidden className="flex shrink-0 items-center">
      {tabs
        .slice(0, ICONS)
        .toReversed()
        .map((tab, index) => (
          <SiteTile
            key={tab.ref}
            url={tab.url}
            title={tab.title}
            icon={tab.icon}
            className={
              index === 0 ? "size-4 rounded-sm" : "-ms-1 size-4 rounded-sm ring-2 ring-surface"
            }
          />
        ))}
    </span>
  );
}
