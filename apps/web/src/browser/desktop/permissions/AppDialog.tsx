// SPDX-License-Identifier: AGPL-3.0-or-later
import { AlertDialog } from "@base-ui/react/alert-dialog";
import type { SiteAnswer } from "@j3-bots/desktop-bridge";
import { useRef, useState } from "react";
import { useI18n } from "../../../app/context";
import { Button } from "../../../components/ui/button";
import { Checkbox } from "../../../components/ui/checkbox";
import {
  alertPanel,
  dialogActions,
  dialogBackdrop,
  dialogDescription,
  dialogTitle,
} from "../../../components/ui/dialog";
import { cn } from "../../../lib/cn";

/**
 * The question a page's link for another app asks over the page, as
 * Chrome's does (decision 0162): open it in the app the system names, and,
 * for a secure site, whether to open such links from it always. Cancel is
 * where the keys start. Only the person is asked: a bot's link opens
 * nothing.
 */
export function AppDialog({
  site,
  app,
  always,
  onAnswer,
}: {
  /** The page's site, as the person reads it. */
  readonly site: string;
  readonly app: string;
  /** Whether the site may be told to open such links always. */
  readonly always: boolean;
  readonly onAnswer: (answer: SiteAnswer) => void;
}) {
  const { t } = useI18n();
  const cancel = useRef<HTMLButtonElement>(null);
  const [keep, setKeep] = useState(false);
  return (
    <AlertDialog.Root
      open
      onOpenChange={(next) => {
        if (!next) onAnswer({ _tag: "dismiss" });
      }}
    >
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className={cn(dialogBackdrop, "z-50")} />
        <AlertDialog.Popup className={cn(alertPanel("sm"), "z-50")} initialFocus={cancel}>
          <AlertDialog.Title className={dialogTitle}>
            {t("desktopBrowser.apps.title", { app })}
          </AlertDialog.Title>
          <AlertDialog.Description className={dialogDescription}>
            {t("desktopBrowser.apps.body", { site })}
          </AlertDialog.Description>
          {always && (
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={keep} onCheckedChange={setKeep} />
              {t("desktopBrowser.apps.always", { site })}
            </label>
          )}
          <div className={dialogActions}>
            <AlertDialog.Close ref={cancel} render={<Button />}>
              {t("desktopBrowser.apps.cancel")}
            </AlertDialog.Close>
            <Button
              variant="primary"
              onClick={() => onAnswer({ _tag: "open", always: always && keep })}
            >
              {t("desktopBrowser.apps.open", { app })}
            </Button>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
