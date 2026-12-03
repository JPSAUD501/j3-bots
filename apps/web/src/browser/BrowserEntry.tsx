// SPDX-License-Identifier: AGPL-3.0-or-later
import { type BotBrowsing, botBrowsing } from "@j3-bots/client-runtime/presentation";
import type { Bot, BotId, BrowserTabRef } from "@j3-bots/contracts";
import { EyeOffIcon, GlobeIcon, PlusIcon } from "lucide-react";
import type { ReactElement } from "react";
import { useI18n } from "../app/context";
import { Button } from "../components/ui/button";
import { ContextMenu, ContextMenuPopup, ContextMenuTrigger, MenuItem } from "../components/ui/menu";
import { Hint } from "../components/ui/tooltip";
import type { DesktopBrowserBridge } from "../live/desktop";
import { useViewerTabs } from "./context";
import { TabDot, type TabMark } from "./TabDot";
import { rosterEntry } from "../components/rosterEntry";
import { Icon } from "../components/ui/icon";

/**
 * The way into the browser, in the roster's footer above Settings: a row in
 * the whole roster, its globe alone on the rail. In the desktop app it opens
 * the app's browser in its own window, or brings that window forward, and a
 * right-click offers a new tab or a private one. Elsewhere it opens the
 * viewer at the tab a bot is on, the selected bot's when it browses. On a
 * server that shares its tabs it always shows, so the person can open the
 * server's browser and start a tab of their own: with no bot on a tab, it
 * opens the viewer on the selected bot's conversation, or the first bot's.
 * From a server before shared tabs, which gives the person no tab of their
 * own, it shows only while a bot is on a tab. Its dot says a bot is on a
 * tab, as the one on a bot's card does.
 */
export function BrowserEntry({
  bots,
  selected,
  desktop,
  compact,
  onSee,
}: {
  /** Every bot in the roster, in its order. */
  readonly bots: ReadonlyArray<Bot>;
  /** The bot whose conversation shows, whose tab the globe opens first. */
  readonly selected: BotId | null;
  /** The desktop app's browser, and the tabs it runs; null elsewhere. */
  readonly desktop: {
    readonly bridge: DesktopBrowserBridge;
    readonly tabs: ReadonlySet<BrowserTabRef>;
  } | null;
  readonly compact: boolean;
  /** Opens the viewer over a bot's conversation, at a tab or at the bot's front tab. */
  readonly onSee: (botId: BotId, tab: BrowserTabRef | "front") => void;
}) {
  const { t } = useI18n();
  // The viewer opens over a bot's conversation: the one shown, else the first bot's.
  const host = selected ?? bots[0]?.id ?? null;
  const { tabs, shared } = useViewerTabs(host);
  // In the desktop app, the bots on the tabs its window shows; elsewhere, on any tab.
  const shown =
    tabs === null ? [] : desktop === null ? tabs : tabs.filter((tab) => desktop.tabs.has(tab.ref));
  const on = bots.flatMap((bot) => botBrowsing(shown, bot.id) ?? []);
  const first = on.find((each) => each.botId === selected) ?? on[0];
  if (desktop === null && first === undefined && !(shared && host !== null)) return null;
  const onIt = first === undefined ? undefined : bots.find((bot) => bot.id === first.botId);
  const onTab =
    onIt === undefined ? undefined : t("browser.header.onTab", { name: onIt.profile.name });
  const label =
    desktop !== null || onIt === undefined
      ? t("browser.open")
      : t("browser.header.open", { name: onIt.profile.name });
  const mark = markOf(on);
  const open = () => {
    if (desktop !== null) desktop.bridge.command({ _tag: "openWindow" });
    else if (first !== undefined) onSee(first.botId, first.tab.ref);
    else if (host !== null) onSee(host, "front");
  };
  const globe = (
    <span className="relative inline-flex">
      <Icon icon={GlobeIcon} />
      {mark !== null && <TabDot mark={mark} className="-end-1 -top-1 size-2 ring-sidebar" />}
    </span>
  );
  const button = (
    <Button
      variant="ghost-muted"
      size={compact ? "icon" : "default"}
      className={compact ? undefined : rosterEntry}
      onClick={open}
      aria-label={label}
      aria-description={onTab}
    >
      {globe}
      {!compact && t("browser.entry")}
    </Button>
  );
  // In the desktop app, its right-click menu: what a browser's icon offers in a dock.
  const trigger: ReactElement = desktop === null ? button : <ContextMenuTrigger render={button} />;
  const entry = compact ? <Hint label={t("browser.entry")}>{trigger}</Hint> : trigger;
  if (desktop === null) return entry;
  const { bridge } = desktop;
  return (
    <ContextMenu>
      {entry}
      <ContextMenuPopup>
        <MenuItem
          onClick={() => bridge.command({ _tag: "open", private: false })}
          icon={<Icon icon={PlusIcon} />}
        >
          {t("desktopBrowser.newTab")}
        </MenuItem>
        <MenuItem
          onClick={() => bridge.command({ _tag: "open", private: true })}
          icon={<Icon icon={EyeOffIcon} />}
        >
          {t("desktopBrowser.newPrivateTab")}
        </MenuItem>
      </ContextMenuPopup>
    </ContextMenu>
  );
}

/** How the bots stand in the browser: one waits for the person, one acts, or one is on a tab. */
const markOf = (on: ReadonlyArray<BotBrowsing>): TabMark | null => {
  if (on.length === 0) return null;
  if (on.some(({ tab }) => tab.holder._tag === "you")) return "waits";
  if (on.some(({ botId, tab }) => tab.acting === botId)) return "acting";
  return "on";
};
