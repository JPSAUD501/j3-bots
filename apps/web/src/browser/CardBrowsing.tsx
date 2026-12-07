// SPDX-License-Identifier: AGPL-3.0-or-later
import { type BotBrowsing, botBrowsing, siteOf } from "@j3-bots/client-runtime/presentation";
import type { Bot, BrowserTabRef } from "@j3-bots/contracts";
import { useI18n } from "../app/context";
import { Button } from "../components/ui/button";
import { useViewerTabs } from "./context";
import { SiteTile } from "./desktop/SiteTile";

/**
 * In a bot's card, under what it does now, while it is on a tab: the site,
 * how many more tabs it is on, and See, which opens the tab. The browsing
 * bar's way in, kept where the bar is turned off.
 */
export function CardBrowsing({
  bot,
  onSee,
}: {
  readonly bot: Bot;
  readonly onSee: (tab: BrowserTabRef) => void;
}) {
  const { tabs } = useViewerTabs(bot.id);
  const browsing = tabs === null ? null : botBrowsing(tabs, bot.id);
  if (browsing === null) return null;
  return <CardBrowsingView bot={bot} browsing={browsing} onSee={() => onSee(browsing.tab.ref)} />;
}

/** The card's line of what `bot` is on: also what the gallery shows. */
export function CardBrowsingView({
  bot,
  browsing,
  onSee,
}: {
  readonly bot: Bot;
  readonly browsing: BotBrowsing;
  readonly onSee: () => void;
}) {
  const { t, plural } = useI18n();
  const { tab, tabs } = browsing;
  const site = siteOf(tab.url) || t("browser.panel.newTab");
  const more = tabs.length - 1;
  return (
    <div className="mt-2 flex min-h-8 items-center gap-2 text-xs">
      <SiteTile url={tab.url} title={tab.title} icon={tab.icon} className="size-4 rounded-sm" />
      <span className="min-w-0 truncate font-medium">{site}</span>
      {more > 0 && (
        <span className="shrink-0 text-muted-foreground">{plural("card.browsing.more", more)}</span>
      )}
      <Button
        size="sm"
        variant="secondary"
        onClick={onSee}
        aria-label={t("card.browsing.seeTab", { name: bot.profile.name, site })}
        className="ms-auto shrink-0"
      >
        {t("card.browsing.see")}
      </Button>
    </div>
  );
}
