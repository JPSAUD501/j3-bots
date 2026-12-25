// SPDX-License-Identifier: AGPL-3.0-or-later
import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { siteOf } from "@j3-bots/client-runtime/presentation";
import {
  CONTROLS_ROW,
  type DesktopBrowserCommand,
  type DesktopBrowserTab,
  type DesktopWebApp,
} from "@j3-bots/desktop-bridge";
import { ArrowLeftIcon, EllipsisVerticalIcon, RotateCwIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useI18n } from "../../../app/context";
import { ConfirmDialog } from "../../../components/ui/confirm";
import { Icon } from "../../../components/ui/icon";
import { Kbd } from "../../../components/ui/kbd";
import { MenuItem, MenuSeparator } from "../../../components/ui/menu";
import { cn } from "../../../lib/cn";
import { writeClipboard } from "../../../lib/clipboard";
import { type Channels, readableOn } from "../../../live/controlsColor";
import { useUnderControls } from "../../../live/windowControls";
import { control, keys, popup } from "../controls";
import { SiteTile } from "../SiteTile";
import { inAppScope } from "./scope";

// The title bar of a site installed as an app, in its own window (decision
// 0175), as Chrome's: in the app's theme color, the app's icon and the page's
// title, with the page's site beside it once the page leaves the app's
// addresses, back and reload, and the app's menu. No tab strip and no
// address bar: the window is the app's. The window's controls share it, and
// draw their symbols in its text color.

/** The text that reads on the app's color: white, or near black. */
const TEXTS: ReadonlyArray<{ readonly css: string; readonly channels: Channels }> = [
  { css: "#ffffff", channels: [255, 255, 255, 255] },
  { css: "#1f1f1f", channels: [31, 31, 31, 255] },
];

const channelsOf = (hex: string): Channels => [
  Number.parseInt(hex.slice(1, 3), 16),
  Number.parseInt(hex.slice(3, 5), 16),
  Number.parseInt(hex.slice(5, 7), 16),
  255,
];

/** A button of the bar, in its text color whatever the app's color. */
const button =
  "pressable-round inline-flex size-7 shrink-0 items-center justify-center rounded-full text-current opacity-80 outline-none hover:bg-current/10 hover:opacity-100 focus-visible:outline-2 focus-visible:outline-accent disabled:pointer-events-none disabled:opacity-40";

export function AppTitleBar({
  app,
  tab,
  title,
  mac,
  command,
  onFind,
  onPrint,
  onCover,
  popups,
}: {
  readonly app: DesktopWebApp;
  readonly tab: DesktopBrowserTab | null;
  /** What the page in the window is called. */
  readonly title: string;
  readonly mac: boolean;
  readonly command: (command: DesktopBrowserCommand) => void;
  readonly onFind: () => void;
  /** Opens the print preview of the app's page. */
  readonly onPrint: () => void;
  /** Its menu, or the question before uninstalling, opens or closes over the page. */
  readonly onCover: (what: string, covers: boolean) => void;
  /** The icon of the pop-ups the app's page was not let open. */
  readonly popups: ReactNode;
}) {
  const { t } = useI18n();
  useUnderControls(CONTROLS_ROW.webApp);
  const [uninstalling, setUninstalling] = useState(false);
  const color = app.color;
  const text =
    color === null
      ? null
      : (TEXTS[
          readableOn(
            TEXTS.map((each) => each.channels),
            channelsOf(color),
          )
        ]?.css ?? null);
  // A page away from the app's own addresses says whose it is, as Chrome's bar does.
  const away = tab !== null && tab.url !== "" && !inAppScope(tab.url, app.scope);
  return (
    <div
      className={cn(
        "window-row flex shrink-0 items-center gap-1 border-b border-border window-px-2",
        color === null && "bg-sidebar text-foreground",
      )}
      style={{
        height: CONTROLS_ROW.webApp,
        ...(color === null || text === null ? {} : { backgroundColor: color, color: text }),
      }}
    >
      {tab?.canGoBack === true && (
        <button
          type="button"
          className={button}
          aria-label={t("desktopBrowser.back")}
          onClick={() => command({ _tag: "back", tab: tab.ref })}
        >
          <Icon icon={ArrowLeftIcon} className="rtl:-scale-x-100" />
        </button>
      )}
      <SiteTile url={app.start} title={app.name} icon={app.icon} className="ms-1 size-4" />
      <span className="flex min-w-0 flex-1 items-baseline gap-2 px-1 text-sm">
        <span className="truncate">{title}</span>
        {away && <span className="truncate text-xs opacity-70">{siteOf(tab.url)}</span>}
      </span>
      {popups}
      <button
        type="button"
        className={button}
        aria-label={t("desktopBrowser.reload")}
        disabled={tab === null || tab.url === ""}
        onClick={() => {
          if (tab !== null) command({ _tag: "reload", tab: tab.ref });
        }}
      >
        <Icon icon={RotateCwIcon} />
      </button>
      <MenuPrimitive.Root onOpenChange={(open) => onCover("appMenu", open)}>
        <MenuPrimitive.Trigger className={button} aria-label={t("desktopBrowser.apps.menu")}>
          <Icon icon={EllipsisVerticalIcon} />
        </MenuPrimitive.Trigger>
        <MenuPrimitive.Portal>
          <MenuPrimitive.Positioner side="bottom" align="end" sideOffset={6} className="z-50">
            <MenuPrimitive.Popup className={cn(popup, "min-w-60")}>
              {tab !== null && (
                <>
                  <MenuItem onClick={() => command({ _tag: "openInBrowser", tab: tab.ref })}>
                    {t("desktopBrowser.apps.openInBrowser")}
                  </MenuItem>
                  <MenuItem onClick={() => void writeClipboard(tab.url)}>
                    {t("desktopBrowser.share.copyLink")}
                  </MenuItem>
                  <MenuSeparator />
                  <div className="flex h-9 items-center gap-2 px-2.5">
                    <span className="flex-1">{t("desktopBrowser.menu.zoom")}</span>
                    <button
                      type="button"
                      className={control}
                      aria-label={t("desktopBrowser.menu.zoomOut")}
                      onClick={() => command({ _tag: "zoom", tab: tab.ref, to: "out" })}
                    >
                      −
                    </button>
                    <span className="w-10 text-center tabular-nums">{tab.zoom}%</span>
                    <button
                      type="button"
                      className={control}
                      aria-label={t("desktopBrowser.menu.zoomIn")}
                      onClick={() => command({ _tag: "zoom", tab: tab.ref, to: "in" })}
                    >
                      +
                    </button>
                  </div>
                  <MenuItem onClick={onFind}>
                    <span className="flex items-center gap-4">
                      {t("desktopBrowser.menu.find")}
                      <Kbd className="ms-auto">{keys(mac, "Ctrl", "F")}</Kbd>
                    </span>
                  </MenuItem>
                  <MenuItem onClick={onPrint}>
                    <span className="flex items-center gap-4">
                      {t("desktopBrowser.menu.print")}
                      <Kbd className="ms-auto">{keys(mac, "Ctrl", "P")}</Kbd>
                    </span>
                  </MenuItem>
                  <MenuSeparator />
                </>
              )}
              <MenuItem
                destructive
                onClick={() => {
                  setUninstalling(true);
                  onCover("uninstall", true);
                }}
              >
                {t("desktopBrowser.apps.uninstall.menu", { name: app.name })}
              </MenuItem>
            </MenuPrimitive.Popup>
          </MenuPrimitive.Positioner>
        </MenuPrimitive.Portal>
      </MenuPrimitive.Root>
      <ConfirmDialog
        open={uninstalling}
        onOpenChange={(open) => {
          setUninstalling(open);
          onCover("uninstall", open);
        }}
        title={t("desktopBrowser.apps.uninstall.title", { name: app.name })}
        body={t("desktopBrowser.apps.uninstall.body")}
        cancel={t("desktopBrowser.apps.uninstall.cancel")}
        confirm={t("desktopBrowser.apps.uninstall.confirm")}
        onConfirm={() => command({ _tag: "uninstallApp", app: app.id })}
      />
    </div>
  );
}
