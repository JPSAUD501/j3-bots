// SPDX-License-Identifier: AGPL-3.0-or-later
import { botBrowsing } from "@j3-bots/client-runtime/presentation";
import type { Bot } from "@j3-bots/contracts";
import type { DesktopBrowserState } from "@j3-bots/desktop-bridge";
import { AppWindowIcon, GlobeIcon, PanelRightIcon, XIcon } from "lucide-react";
import { useI18n } from "../../app/context";
import { Button } from "../../components/ui/button";
import {
  ContextMenu,
  ContextMenuPopup,
  ContextMenuTrigger,
  MenuItem,
} from "../../components/ui/menu";
import type { DesktopBrowserBridge } from "../../live/desktop";
import { useViewerTabs } from "../context";
import { TabDot, type TabMark } from "../TabDot";
import { livesInWindow } from "./state";

/**
 * In the conversation's header, in the desktop app: the globe that opens the
 * browser beside it, or closes it. While the browser lives in its own window
 * alone, the globe brings that window forward instead: the browser is there,
 * and a tab comes back beside the conversation from its strip or its menu.
 * A dot says one of the conversation's `bots` is on a tab, as the header's
 * globe has elsewhere. Its menu, on a right-click, also opens the browser in
 * its own window, as J3 Browser does.
 */
export function BrowserToggle({
  bots,
  open,
  onToggle,
  bridge,
  state,
}: {
  readonly bots: ReadonlyArray<Bot>;
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly bridge: DesktopBrowserBridge;
  readonly state: DesktopBrowserState | null;
}) {
  const { t } = useI18n();
  const inWindow = !open && state !== null && livesInWindow(state);
  const { tabs } = useViewerTabs(bots[0]?.id ?? null);
  const on = tabs === null ? [] : bots.flatMap((bot) => botBrowsing(tabs, bot.id) ?? []);
  const [first] = on;
  const mark: TabMark | null =
    first === undefined
      ? null
      : on.some(({ tab }) => tab.holder._tag === "you")
        ? "waits"
        : on.some(({ botId, tab }) => tab.acting === botId)
          ? "acting"
          : "on";
  const onIt = first === undefined ? undefined : bots.find((bot) => bot.id === first.botId);
  const onTab =
    onIt === undefined ? undefined : t("browser.header.onTab", { name: onIt.profile.name });
  const label = t(
    open ? "desktopBrowser.close" : inWindow ? "desktopBrowser.raiseWindow" : "browser.open",
  );
  const act = inWindow ? () => bridge.command({ _tag: "raiseWindow" }) : onToggle;
  return (
    <ContextMenu>
      <ContextMenuTrigger
        render={
          <Button
            variant="ghost-muted"
            size="icon"
            onClick={act}
            aria-pressed={open}
            aria-label={label}
            aria-description={onTab}
            title={onTab}
            className="relative"
          >
            <GlobeIcon />
            {mark !== null && <TabDot mark={mark} />}
          </Button>
        }
      />
      <ContextMenuPopup>
        <MenuItem
          onClick={act}
          icon={open ? <XIcon /> : inWindow ? <AppWindowIcon /> : <PanelRightIcon />}
        >
          {label}
        </MenuItem>
        {/* With every tab in its window already, the row above brings it forward. */}
        {!inWindow && (
          <MenuItem onClick={() => bridge.command({ _tag: "openWindow" })} icon={<AppWindowIcon />}>
            {t("desktopBrowser.openWindow")}
          </MenuItem>
        )}
      </ContextMenuPopup>
    </ContextMenu>
  );
}
