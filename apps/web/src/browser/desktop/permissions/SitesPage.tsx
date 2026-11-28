// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SiteDecision, SiteSettings } from "@j3-bots/desktop-bridge";
import { useId } from "react";
import { useI18n } from "../../../app/context";
import { Segmented } from "../../../components/ui/segmented";
import type { InternalPageProps } from "../internal/InternalPage";
import { useDesktopBrowser } from "../state";
import { ClearSiteData } from "./ClearSiteData";
import { hostOf, PERMISSIONS, usePermissionWords } from "./words";

// Every site the person allowed or blocked something for, in the shared
// tabs: each decision to change or take back, and the site's data to clear.
// A private tab's decisions are in its site info, and go with it.

export function SitesPage({ bridge, command }: InternalPageProps) {
  const { t } = useI18n();
  const state = useDesktopBrowser(bridge);
  const sites = state?.sites ?? [];
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex max-w-2xl flex-col gap-5 p-6">
        <header className="flex flex-col gap-1.5">
          <h1 className="text-xl font-semibold">{t("desktopBrowser.permissions.settings")}</h1>
          <p className="text-sm text-muted-foreground">
            {t("desktopBrowser.permissions.settings.description")}
          </p>
        </header>
        {state !== null && sites.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("desktopBrowser.permissions.settings.empty")}
          </p>
        ) : (
          <ul className="flex flex-col gap-3">
            {sites.map((site) => (
              <Site key={site.origin} site={site} command={command} />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function Site({
  site,
  command,
}: {
  readonly site: SiteSettings;
  readonly command: InternalPageProps["command"];
}) {
  const { t } = useI18n();
  const { name } = usePermissionWords();
  const id = useId();
  const rules = PERMISSIONS.flatMap((permission) =>
    site.rules.filter((rule) => rule.permission === permission),
  );
  const options: ReadonlyArray<{ readonly value: SiteDecision; readonly label: string }> = [
    { value: "allow", label: t("desktopBrowser.permissions.allow") },
    { value: "block", label: t("desktopBrowser.permissions.block") },
  ];
  return (
    <li className="flex flex-col gap-1 rounded-lg border border-border p-3 text-sm">
      <div className="flex items-center gap-2 pb-1">
        <h2 className="min-w-0 flex-1 truncate font-medium">{hostOf(site.origin)}</h2>
        <button
          type="button"
          className="pressable h-7 rounded-full px-2.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
          onClick={() => command({ _tag: "resetSite", origin: site.origin, tab: null })}
        >
          {t("desktopBrowser.permissions.reset")}
        </button>
      </div>
      {rules.map((rule) => (
        <div key={rule.permission} className="flex items-center gap-3 py-1">
          <span id={`${id}-${rule.permission}`} className="min-w-0 flex-1 truncate">
            {name(rule.permission)}
          </span>
          <div className="w-44 shrink-0">
            <Segmented<SiteDecision>
              value={rule.decision}
              options={options}
              labelledBy={`${id}-${rule.permission}`}
              onChange={(decision) =>
                command({
                  _tag: "decideSite",
                  origin: site.origin,
                  permission: rule.permission,
                  decision,
                  tab: null,
                })
              }
            />
          </div>
        </div>
      ))}
      <div className="-mx-2.5 pt-1">
        <ClearSiteData site={site.site} />
      </div>
    </li>
  );
}
