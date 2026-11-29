// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Bot } from "@j3-bots/contracts";
import { GlobeIcon } from "lucide-react";
import { useI18n } from "../app/context";
import { Button } from "../components/ui/button";
import { useBrowserTabs } from "./context";
import { frontTab } from "@j3-bots/client-runtime/presentation";
import { TabDot } from "./TabDot";

/** Whether the bot's turn is using its browser right now, as its state says. */
const actsInBrowser = (bot: Bot): boolean =>
  bot.state._tag === "working" && bot.state.tool === "browser" && !bot.state.stalled;

/**
 * In the conversation's header while the bot has a tab: a globe that opens
 * the viewer, with a dot that says the bot is on a tab. The dot breathes
 * while the bot acts in the browser, and holds still in the waiting color
 * while the bot waits for this device's use of its tab.
 */
export function BrowserIndicator({
  bot,
  open,
  onOpen,
}: {
  readonly bot: Bot;
  /** The viewer is open. */
  readonly open: boolean;
  readonly onOpen: () => void;
}) {
  const { t } = useI18n();
  const tabs = useBrowserTabs(bot.id);
  const tab = tabs === null ? null : frontTab(tabs);
  if (tab === null) return null;
  // This device's use of a tab holds it: the bots on it wait.
  const yours = tabs?.some((each) => each.controller === "you") === true;
  const acting = !yours && actsInBrowser(bot);
  const name = bot.profile.name;
  return (
    <Button
      variant="ghost-muted"
      size="icon"
      onClick={onOpen}
      aria-pressed={open}
      aria-label={t("browser.header.open", { name })}
      aria-description={
        yours
          ? t("browser.line.waitsForYou.one", { names: name })
          : acting
            ? t("browser.line.acting", { name })
            : t("browser.header.onTab", { name })
      }
      title={t("browser.header.onTab", { name })}
      className="pop-in relative"
    >
      <GlobeIcon />
      <TabDot mark={yours ? "waits" : acting ? "acting" : "on"} />
    </Button>
  );
}
