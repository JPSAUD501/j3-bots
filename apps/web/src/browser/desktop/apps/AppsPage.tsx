// SPDX-License-Identifier: AGPL-3.0-or-later
import { siteOf } from "@j3-bots/client-runtime/presentation";
import type { DesktopWebApp } from "@j3-bots/desktop-bridge";
import { useState } from "react";
import { useI18n } from "../../../app/context";
import { Button } from "../../../components/ui/button";
import { ConfirmDialog } from "../../../components/ui/confirm";
import type { InternalPageProps } from "../internal/InternalPage";
import { SiteTile } from "../SiteTile";
import { useDesktopBrowser } from "../state";

// The sites the person installed as apps (decision 0175), as Chrome's
// chrome://apps lists them: each to open in its own window, or to uninstall,
// which takes its shortcut in the system with it.

export function AppsPage({ bridge, command }: InternalPageProps) {
  const { t } = useI18n();
  const state = useDesktopBrowser(bridge);
  const apps = state?.apps ?? [];
  // The app the person asked to uninstall last, named as the question closes too.
  const [uninstalling, setUninstalling] = useState<{
    readonly app: DesktopWebApp;
    readonly open: boolean;
  } | null>(null);
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex max-w-2xl flex-col gap-5 p-6">
        <header className="flex flex-col gap-1">
          <h1 className="display-type text-xl">{t("desktopBrowser.apps")}</h1>
          <p className="text-sm text-muted-foreground">{t("desktopBrowser.apps.description")}</p>
        </header>
        {state !== null && apps.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("desktopBrowser.apps.none")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {apps.map((app) => (
              <li
                key={app.id}
                className="flex items-center gap-3 rounded-lg border border-border p-3 text-sm"
              >
                <SiteTile
                  url={app.start}
                  title={app.name}
                  icon={app.icon}
                  className="size-8 rounded-lg text-sm"
                />
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-medium">{app.name}</span>
                  <span className="truncate text-xs text-muted-foreground">
                    {siteOf(app.start)}
                  </span>
                </div>
                <Button size="sm" onClick={() => command({ _tag: "launchApp", app: app.id })}>
                  {t("desktopBrowser.apps.launch")}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setUninstalling({ app, open: true })}
                >
                  {t("desktopBrowser.apps.uninstall")}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <ConfirmDialog
        open={uninstalling?.open === true}
        onOpenChange={(open) => setUninstalling((asked) => asked && { ...asked, open })}
        title={t("desktopBrowser.apps.uninstall.title", { name: uninstalling?.app.name ?? "" })}
        body={t("desktopBrowser.apps.uninstall.body")}
        cancel={t("desktopBrowser.apps.uninstall.cancel")}
        confirm={t("desktopBrowser.apps.uninstall.confirm")}
        onConfirm={() => {
          if (uninstalling !== null) command({ _tag: "uninstallApp", app: uninstalling.app.id });
        }}
      />
    </div>
  );
}
