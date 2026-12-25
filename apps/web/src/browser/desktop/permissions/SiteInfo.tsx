// SPDX-License-Identifier: AGPL-3.0-or-later
import { Popover } from "@base-ui/react/popover";
import type {
  DesktopBrowserCommand,
  DesktopBrowserTab,
  SiteSettings,
} from "@j3-bots/desktop-bridge";
import { BotIcon, SlidersHorizontalIcon, TriangleAlertIcon } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useI18n } from "../../../app/context";
import { Switch } from "../../../components/ui/switch";
import { cn } from "../../../lib/cn";
import type { DesktopBrowserBridge } from "../../../live/desktop";
import { popup } from "../controls";
import { AskFirst } from "./AskFirst";
import { SiteConnection } from "./SiteConnection";
import { ClearSiteData } from "./ClearSiteData";
import { hostOf, PERMISSIONS, usePermissionWords } from "./words";
import { Icon } from "../../../components/ui/icon";

// What the person decided for the site in the tab, from the start of the
// address bar: each permission they allowed or blocked, its zoom, clearing
// what it keeps, and every site's settings.

/** The site `tab` shows: none on a new tab, or on one of the app's own pages. */
const siteShown = (tab: DesktopBrowserTab) =>
  tab.internal === null && tab.url !== "" ? tab.site : null;

/** Whether `tab` has a site to say something about. */
export const hasSiteInfo = (tab: DesktopBrowserTab) => siteShown(tab) !== null;

/** The info of the site `tab` shows, open until the tab shows none. Keyed by the tab, it closes with it. */
export function TabSiteInfo({
  bridge,
  tab,
  command,
  onCover,
}: {
  readonly bridge: DesktopBrowserBridge;
  readonly tab: DesktopBrowserTab;
  readonly command: (command: DesktopBrowserCommand) => void;
  /** It opens or closes, over the page. */
  readonly onCover: (what: string, covers: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const site = siteShown(tab);
  if (open && site === null) setOpen(false);
  useEffect(() => {
    onCover("siteInfo", open);
    return () => onCover("siteInfo", false);
  }, [onCover, open]);
  return site === null ? null : (
    <SiteInfo
      bridge={bridge}
      tab={tab}
      site={site}
      command={command}
      open={open}
      onOpen={setOpen}
    />
  );
}

function SiteInfo({
  bridge,
  tab,
  site,
  command,
  open,
  onOpen,
}: {
  readonly bridge: DesktopBrowserBridge;
  readonly tab: DesktopBrowserTab;
  readonly site: SiteSettings;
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
    "ink inline-flex size-7 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground";
  return (
    <Popover.Root open={open} onOpenChange={onOpen}>
      <Popover.Trigger
        className={cn(
          "ink -ms-1.5 inline-flex size-6 items-center justify-center rounded-full text-muted-foreground outline-none hover:bg-muted-strong hover:text-foreground focus-visible:outline-2 focus-visible:outline-accent",
          open && "bg-muted-strong text-foreground",
        )}
        aria-label={t("desktopBrowser.permissions.info")}
        title={t("desktopBrowser.permissions.info")}
      >
        <Icon icon={SlidersHorizontalIcon} size="sm" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="start" sideOffset={8} className="z-50">
          <Popover.Popup className={cn(popup, "flex w-80 flex-col")}>
            <Popover.Title className="truncate px-2.5 pt-1.5 pb-1 font-medium">
              {hostOf(site.origin)}
            </Popover.Title>
            <SiteConnection key={tab.url} bridge={bridge} tab={tab} />
            {tab.unsafe && (
              <div className="flex flex-col items-start gap-1 px-2.5 py-1.5">
                <p className="flex items-center gap-1.5 font-medium text-destructive">
                  <Icon icon={TriangleAlertIcon} size="sm" />
                  {t("desktopBrowser.permissions.info.unsafe")}
                </p>
                <button
                  type="button"
                  className="ink -mx-1.5 h-8 rounded-md px-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
                  onClick={() => {
                    onOpen(false);
                    command({ _tag: "certificateWarnings", tab: tab.ref });
                  }}
                >
                  {t("desktopBrowser.permissions.info.warnAgain")}
                </button>
                <div className="-mx-2.5 my-1 h-px self-stretch bg-border" />
              </div>
            )}
            {tab.botOn && (
              <p className="mx-1 my-1 flex gap-2 rounded-md bg-muted px-2 py-1.5 text-xs text-muted-foreground">
                <Icon icon={BotIcon} size="sm" className="mt-px" />
                {t("desktopBrowser.permissions.info.botOn")}
              </p>
            )}
            {rules.length === 0 && site.apps.length === 0 ? (
              <p className="px-2.5 py-1.5 text-muted-foreground">
                {t("desktopBrowser.permissions.info.none")}
              </p>
            ) : (
              <ul className="flex flex-col">
                {site.apps.map((scheme) => (
                  <li key={`app:${scheme}`} className={row}>
                    <span className="min-w-0 flex-1 truncate">
                      {t("desktopBrowser.apps.kept", { scheme: `${scheme}:` })}
                    </span>
                    <AskFirst
                      origin={site.origin}
                      scheme={scheme}
                      tab={tab.ref}
                      command={command}
                    />
                  </li>
                ))}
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
            {(rules.length > 0 || site.apps.length > 0) && (
              <button
                type="button"
                className="ink mx-1 h-8 self-start rounded-md px-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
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
                className="ink h-7 w-12 rounded-full text-center tabular-nums hover:bg-muted"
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
            {/* The private windows' data goes with the last of them: only a shared tab's site keeps any. */}
            {!tab.private && <ClearSiteData key={site.site} site={site.site} />}
            <button
              type="button"
              className="ink flex h-8 w-full items-center rounded-md px-2.5 text-start hover:bg-muted"
              onClick={() => {
                onOpen(false);
                command({ _tag: "openPage", page: "sites" });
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
