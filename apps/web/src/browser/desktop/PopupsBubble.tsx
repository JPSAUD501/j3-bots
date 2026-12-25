// SPDX-License-Identifier: AGPL-3.0-or-later
import type {
  DesktopBrowserCommand,
  DesktopBrowserTab,
  SiteSettings,
} from "@j3-bots/desktop-bridge";
import { SquareXIcon } from "lucide-react";
import { useId } from "react";
import { useI18n } from "../../app/context";
import { Icon } from "../../components/ui/icon";
import { Switch } from "../../components/ui/switch";
import { cn } from "../../lib/cn";
import type { DesktopBrowserBridge } from "../../live/desktop";
import type { IconBubble } from "./iconBubble";
import { PageBubble } from "./PageBubble";
import { hostOf } from "./permissions/words";

// The pop-ups a page was not let open, as Chrome's page action is: an icon at
// the end of the address only while there are some, and under it, on a click,
// their addresses, each to open once, and whether the site's always open.

export function PopupsIcon({
  bubble,
  tab,
  inTitle = false,
}: {
  readonly bubble: IconBubble;
  readonly tab: DesktopBrowserTab;
  /** In a title bar, whose text color it takes, rather than in an address. */
  readonly inTitle?: boolean;
}) {
  const { t } = useI18n();
  const { openOn, setAnchor, press } = bubble;
  const open = openOn === tab.ref;
  const label = t("desktopBrowser.popups.icon");
  return (
    <button
      ref={setAnchor}
      type="button"
      className={cn(
        "ink inline-flex size-6 shrink-0 items-center justify-center rounded-full outline-none focus-visible:outline-2 focus-visible:outline-accent",
        inTitle
          ? "text-current hover:bg-current/10"
          : "text-muted-foreground hover:bg-muted-strong hover:text-foreground",
        open && (inTitle ? "bg-current/10" : "bg-muted-strong text-foreground"),
      )}
      aria-label={label}
      aria-expanded={open}
      title={label}
      onClick={(event) => press(event.detail === 0)}
    >
      <Icon icon={SquareXIcon} size="sm" />
    </button>
  );
}

export function PopupsBubble({
  bridge,
  tab,
  bubble,
  inPage,
  command,
}: {
  readonly bridge: DesktopBrowserBridge;
  readonly tab: DesktopBrowserTab | null;
  readonly bubble: IconBubble;
  readonly inPage: boolean;
  readonly command: (command: DesktopBrowserCommand) => void;
}) {
  const { t } = useI18n();
  const popups = tab?.blockedPopups ?? [];
  const open = tab !== null && popups.length > 0 && bubble.openOn === tab.ref;
  return (
    <PageBubble
      bridge={bridge}
      bubble="popups"
      open={open}
      place={{ at: "under", anchor: bubble.anchor, align: "end" }}
      focus={bubble.focus}
      inPage={inPage}
      label={t("desktopBrowser.popups.icon")}
      onLeave={bubble.close}
      onEscape={bubble.close}
      className="flex w-80 flex-col gap-2 p-4"
    >
      <p className="text-sm font-medium text-foreground">{t("desktopBrowser.popups.title")}</p>
      <ul className="-mx-2 flex max-h-40 flex-col overflow-y-auto">
        {popups
          // One the page meant to write into itself has nothing to open on its own.
          .filter(({ url }) => url !== "")
          .map(({ id, url }) => (
            <li key={id}>
              <button
                type="button"
                className="ink block h-8 w-full truncate rounded-md px-2 text-start text-sm text-accent outline-none hover:bg-muted focus-visible:outline-2 focus-visible:outline-accent"
                title={url}
                onClick={() => {
                  if (tab !== null) command({ _tag: "openPopup", tab: tab.ref, popup: id });
                  bubble.close();
                }}
              >
                {url}
              </button>
            </li>
          ))}
      </ul>
      {tab?.site != null && <AlwaysAllow tab={tab} site={tab.site} command={command} />}
    </PageBubble>
  );
}

function AlwaysAllow({
  tab,
  site,
  command,
}: {
  readonly tab: DesktopBrowserTab;
  readonly site: SiteSettings;
  readonly command: (command: DesktopBrowserCommand) => void;
}) {
  const { t } = useI18n();
  const id = useId();
  return (
    <div className="flex items-center gap-3 border-t border-border pt-3">
      <label htmlFor={id} className="min-w-0 flex-1 text-sm text-foreground wrap-anywhere">
        {t("desktopBrowser.popups.always", { site: hostOf(site.origin) })}
      </label>
      <Switch
        id={id}
        checked={site.rules.some(
          ({ permission, decision }) => permission === "popups" && decision === "allow",
        )}
        onCheckedChange={(allowed) =>
          command({
            _tag: "decideSite",
            origin: site.origin,
            permission: "popups",
            decision: allowed ? "allow" : "block",
            tab: tab.ref,
          })
        }
      />
    </div>
  );
}
