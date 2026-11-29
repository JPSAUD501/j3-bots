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

/**
 * The way into the browser, in the roster's footer above Settings: a row in
 * the whole roster, its globe alone on the rail. In the desktop app it opens
 * the app's browser in its own window, or brings that window forward, and a
 * right-click offers a new tab or a private one. Elsewhere there is no
 * browser of the person's own: the globe shows while a bot is on a tab and
 * opens the viewer at it, the selected bot's when it browses. Its dot says a
 * bot is on a tab, as the one on a bot's card does.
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
  /** Opens the viewer at the tab a bot is on. */
  readonly onSee: (botId: BotId, tab: BrowserTabRef) => void;
}) {
  const { t } = useI18n();
  const { tabs } = useViewerTabs(selected ?? bots[0]?.id ?? null);
  // In the desktop app, the bots on the tabs its window shows; elsewhere, on any tab.
  const shown =
    tabs === null ? [] : desktop === null ? tabs : tabs.filter((tab) => desktop.tabs.has(tab.ref));
  const on = bots.flatMap((bot) => botBrowsing(shown, bot.id) ?? []);
  const first = on.find((each) => each.botId === selected) ?? on[0];
  if (desktop === null && first === undefined) return null;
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
  };
  const globe = (
    <span className="relative inline-flex">
      <GlobeIcon aria-hidden className="size-4" />
      {mark !== null && <TabDot mark={mark} className="-end-1 -top-1 size-2 ring-sidebar" />}
    </span>
  );
  const button = (
    <Button
      variant="ghost-muted"
      size={compact ? "icon" : "default"}
      className={compact ? undefined : "w-full justify-start px-2"}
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
          icon={<PlusIcon />}
        >
          {t("desktopBrowser.newTab")}
        </MenuItem>
        <MenuItem
          onClick={() => bridge.command({ _tag: "open", private: true })}
          icon={<EyeOffIcon />}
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
