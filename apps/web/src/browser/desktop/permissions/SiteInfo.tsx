// SPDX-License-Identifier: AGPL-3.0-or-later
import { Popover } from "@base-ui/react/popover";
import type {
  BrowserPlace,
  DesktopBrowserCommand,
  DesktopBrowserTab,
  SiteSettings,
} from "@j3-bots/desktop-bridge";
import { BotIcon, SlidersHorizontalIcon } from "lucide-react";
import { useId } from "react";
import { useI18n } from "../../../app/context";
import { Switch } from "../../../components/ui/switch";
import { cn } from "../../../lib/cn";
import { popup } from "../controls";
import { ClearSiteData } from "./ClearSiteData";
import { hostOf, PERMISSIONS, usePermissionWords } from "./words";

// What the person decided for the site in the tab, from the start of the
// address bar: each permission they allowed or blocked, its zoom, clearing
// what it keeps, and every site's settings.

export function SiteInfo({
  tab,
  site,
  place,
  command,
  open,
  onOpen,
}: {
  readonly tab: DesktopBrowserTab;
  readonly site: SiteSettings;
  readonly place: BrowserPlace;
  readonly command: (command: DesktopBrowserCommand) => void;
  readonly open: boolean;
  /** It opens or closes, over the page. */
  readonly onOpen: (open: boolean) => void;
}) {
  const { t } = useI18n();
  const { name } = usePermissionWords();
  const id = useId();
  const rules = PERMISSIONS.flatMap((permission) =>
    site.rules.filter((rule) => rule.permission === permission),
  );
  const row = "flex min-h-10 items-center gap-2 px-2.5 py-1";
  const step =
    "pressable-round inline-flex size-7 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground";
  return (
    <Popover.Root open={open} onOpenChange={onOpen}>
      <Popover.Trigger
        className={cn(
          "pressable-round -ms-1.5 inline-flex size-6 items-center justify-center rounded-full text-muted-foreground outline-none hover:bg-muted-strong hover:text-foreground focus-visible:outline-2 focus-visible:outline-accent [&_svg]:size-3.5",
          open && "bg-muted-strong text-foreground",
        )}
        aria-label={t("desktopBrowser.permissions.info")}
        title={t("desktopBrowser.permissions.info")}
      >
        <SlidersHorizontalIcon />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="start" sideOffset={8} className="z-50">
          <Popover.Popup className={cn(popup, "flex w-80 flex-col")}>
            <Popover.Title className="truncate px-2.5 pt-1.5 pb-1 font-medium">
              {hostOf(site.origin)}
            </Popover.Title>
            {tab.botOn && (
              <p className="mx-1 my-1 flex gap-2 rounded-md bg-muted px-2 py-1.5 text-xs text-muted-foreground">
                <BotIcon aria-hidden className="mt-px size-3.5 shrink-0" />
                {t("desktopBrowser.permissions.info.botOn")}
              </p>
            )}
            {rules.length === 0 ? (
              <p className="px-2.5 py-1.5 text-muted-foreground">
                {t("desktopBrowser.permissions.info.none")}
              </p>
            ) : (
              <ul className="flex flex-col">
                {rules.map((rule) => (
                  <li key={rule.permission} className={row}>
                    <div className="flex min-w-0 flex-1 flex-col leading-tight">
                      <label htmlFor={`${id}-${rule.permission}`} className="truncate">
                        {name(rule.permission)}
                      </label>
                      {/* The switch says it already: this is for the eye. */}
                      <span aria-hidden className="text-xs text-muted-foreground">
                        {t(
                          rule.decision === "allow"
                            ? "desktopBrowser.permissions.allowed"
                            : "desktopBrowser.permissions.blocked",
                        )}
                      </span>
                    </div>
                    <Switch
                      id={`${id}-${rule.permission}`}
                      checked={rule.decision === "allow"}
                      onCheckedChange={(allowed) =>
                        command({
                          _tag: "decideSite",
                          origin: site.origin,
                          permission: rule.permission,
                          decision: allowed ? "allow" : "block",
                          tab: tab.ref,
                        })
                      }
                    />
                  </li>
                ))}
              </ul>
            )}
            {rules.length > 0 && (
              <button
                type="button"
                className="pressable mx-1 h-8 self-start rounded-md px-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
                onClick={() => command({ _tag: "resetSite", origin: site.origin, tab: tab.ref })}
              >
                {t("desktopBrowser.permissions.reset")}
              </button>
            )}
            {tab.private && (
              <p className="px-2.5 py-1 text-xs text-muted-foreground">
                {t("desktopBrowser.permissions.info.private")}
              </p>
            )}
            <div className="my-1 h-px bg-border" />
            <div className={row}>
              <span className="flex-1">{t("desktopBrowser.menu.zoom")}</span>
              <button
                type="button"
                className={step}
                aria-label={t("desktopBrowser.menu.zoomOut")}
                onClick={() => command({ _tag: "zoom", tab: tab.ref, to: "out" })}
              >
                −
              </button>
              <button
                type="button"
                className="pressable h-7 w-12 rounded-full text-center tabular-nums hover:bg-muted"
                aria-label={t("desktopBrowser.zoomReset", { percent: String(tab.zoom) })}
                onClick={() => command({ _tag: "zoom", tab: tab.ref, to: "reset" })}
              >
                {tab.zoom}%
              </button>
              <button
                type="button"
                className={step}
                aria-label={t("desktopBrowser.menu.zoomIn")}
                onClick={() => command({ _tag: "zoom", tab: tab.ref, to: "in" })}
              >
                +
              </button>
            </div>
            <div className="my-1 h-px bg-border" />
            {/* A private tab's data goes with it: only a shared tab's site keeps any. */}
            {!tab.private && <ClearSiteData key={site.site} site={site.site} />}
            <button
              type="button"
              className="pressable flex h-8 w-full items-center rounded-md px-2.5 text-start hover:bg-muted"
              onClick={() => {
                onOpen(false);
                command({ _tag: "openPage", page: "sites", place });
              }}
            >
              {t("desktopBrowser.permissions.settings")}
            </button>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
