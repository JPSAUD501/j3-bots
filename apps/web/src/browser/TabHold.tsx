// SPDX-License-Identifier: AGPL-3.0-or-later
import type { TabLine } from "@j3-bots/client-runtime/presentation";
import { botNames } from "@j3-bots/client-runtime/wording";
import type { BotId } from "@j3-bots/contracts";
import { useBots, useI18n } from "../app/context";
import { Button } from "../components/ui/button";
import { cn } from "../lib/cn";

/**
 * Who has the tab, at the end of the viewer's toolbar, or of the address in
 * the desktop's browser (`inAddress`), in as few words as do: Wait for me
 * while bots are on it; who waits for the person; the countdown with Now once
 * the person stops; Continue after Wait for me; and what holds it elsewhere.
 * It never says what a bot is doing: its pointer shows that on the page, and
 * the conversation keeps each step. Nothing while no bot is on the tab.
 */
export function TabHold({
  line,
  inAddress = false,
  onWait,
  onGiveBack,
}: {
  /** What `usePageUse` gives. */
  readonly line: TabLine;
  readonly inAddress?: boolean;
  readonly onWait: () => void;
  /** Now and Continue: the bots go on at once. */
  readonly onGiveBack: () => void;
}) {
  const i18n = useI18n();
  const { t, plural } = i18n;
  const bots = useBots();
  const nameOf = (botId: BotId) => bots.get(botId)?.profile.name ?? t("bot.unknown");
  // As tall as the icons at the address's end, so the bar keeps its height.
  const size = cn("shrink-0", inAddress && "h-6 rounded-full px-2");
  const waiting = (on: ReadonlyArray<BotId>) =>
    plural("browser.line.waitsForYou", on.length, { names: botNames(on, nameOf, i18n) });
  switch (line._tag) {
    case "empty":
      return null;
    case "on-it":
      return (
        <Button variant="ghost-muted" size="sm" className={size} onClick={onWait}>
          {t("browser.sheet.waitForMe")}
        </Button>
      );
    case "waits-for-you":
      return (
        <span
          role="status"
          title={waiting(line.bots)}
          className={cn(
            "text-xs text-muted-foreground",
            inAddress ? "shrink-0" : "min-w-0 truncate",
          )}
        >
          {/* The page's address keeps its place, however long the bots' names are. */}
          {inAddress ? t("browser.line.waiting") : waiting(line.bots)}
        </span>
      );
    case "back-in":
      return (
        <span className="flex shrink-0 items-center gap-2">
          <span role="status" className="text-xs text-muted-foreground tabular-nums">
            {t("browser.line.backIn", { seconds: String(line.seconds) })}
          </span>
          <Button
            variant="outline"
            size="sm"
            className={size}
            onClick={onGiveBack}
            title={waiting(line.bots)}
          >
            {t("browser.line.now")}
          </Button>
        </span>
      );
    case "waits-until-continue":
      return (
        <Button
          variant="outline"
          size="sm"
          className={size}
          onClick={onGiveBack}
          title={line.bots.length === 0 ? undefined : waiting(line.bots)}
        >
          {t("browser.line.continue")}
        </Button>
      );
    case "elsewhere":
    case "signing-in":
      return (
        <span role="status" className="shrink-0 text-xs text-muted-foreground">
          {t(line._tag === "elsewhere" ? "browser.line.elsewhere" : "browser.line.signingIn")}
        </span>
      );
  }
}
