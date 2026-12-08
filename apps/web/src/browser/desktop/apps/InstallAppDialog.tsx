// SPDX-License-Identifier: AGPL-3.0-or-later
import { AlertDialog } from "@base-ui/react/alert-dialog";
import { siteOf } from "@j3-bots/client-runtime/presentation";
import {
  type DesktopBrowserCommand,
  type DesktopBrowserTab,
  MAX_APP_NAME,
} from "@j3-bots/desktop-bridge";
import { useState } from "react";
import { useI18n } from "../../../app/context";
import { Button } from "../../../components/ui/button";
import {
  alertPanel,
  dialogActions,
  dialogBackdrop,
  dialogTitle,
} from "../../../components/ui/dialog";
import { lineField } from "../../../components/ui/field";
import { cn } from "../../../lib/cn";
import { SiteTile } from "../SiteTile";

// Installing the site of the tab in front as an app (decision 0175), as
// Chrome asks it: the app's icon, its name, which the person may change, and
// its site. Nothing is installed until they say so.

/** What the dialog installs: the tab, and the name the site's manifest gives its app. */
export interface Installing {
  readonly tab: DesktopBrowserTab;
  readonly name: string;
}

export function InstallAppDialog({
  installing,
  onClose,
  command,
}: {
  readonly installing: Installing | null;
  readonly onClose: () => void;
  readonly command: (command: DesktopBrowserCommand) => void;
}) {
  const { t } = useI18n();
  // The last one asked about, which the dialog keeps showing as it closes; the name, as the
  // manifest gives it each time the dialog opens.
  const [last, setLast] = useState(installing);
  const [name, setName] = useState(installing?.name ?? "");
  const [open, setOpen] = useState(installing !== null);
  if ((installing !== null) !== open) {
    setOpen(installing !== null);
    if (installing !== null) {
      setLast(installing);
      setName(installing.name);
    }
  }
  const shown = installing ?? last;
  const named = name.trim();
  const install = () => {
    if (installing === null || named === "") return;
    command({ _tag: "installApp", tab: installing.tab.ref, name: named });
    onClose();
  };
  return (
    <AlertDialog.Root open={installing !== null} onOpenChange={(open) => !open && onClose()}>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className={cn(dialogBackdrop, "z-50")} />
        <AlertDialog.Popup className={cn(alertPanel("sm"), "z-50 gap-3")}>
          {shown !== null && (
            <form
              className="flex flex-col gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                install();
              }}
            >
              <AlertDialog.Title className={dialogTitle}>
                {t("desktopBrowser.apps.install.title")}
              </AlertDialog.Title>
              <div className="flex items-center gap-3">
                <SiteTile
                  url={shown.tab.url}
                  title={shown.name}
                  icon={shown.tab.icon}
                  className="size-10 rounded-lg text-base"
                />
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <input
                    className={lineField}
                    value={name}
                    maxLength={MAX_APP_NAME}
                    aria-label={t("desktopBrowser.apps.install.name")}
                    autoFocus
                    onFocus={(event) => event.currentTarget.select()}
                    onChange={(event) => setName(event.currentTarget.value)}
                  />
                  <AlertDialog.Description className="truncate px-3 text-xs text-muted-foreground">
                    {siteOf(shown.tab.url)}
                  </AlertDialog.Description>
                </div>
              </div>
              <div className={dialogActions}>
                <AlertDialog.Close render={<Button type="button" />}>
                  {t("desktopBrowser.apps.install.cancel")}
                </AlertDialog.Close>
                <Button type="submit" variant="primary" disabled={named === ""}>
                  {t("desktopBrowser.apps.install.install")}
                </Button>
              </div>
            </form>
          )}
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
