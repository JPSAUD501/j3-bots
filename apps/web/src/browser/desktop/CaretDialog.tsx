// SPDX-License-Identifier: AGPL-3.0-or-later
import { AlertDialog } from "@base-ui/react/alert-dialog";
import { useRef, useState } from "react";
import { useI18n } from "../../app/context";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import {
  alertPanel,
  dialogActions,
  dialogBackdrop,
  dialogDescription,
  dialogTitle,
} from "../../components/ui/dialog";
import { cn } from "../../lib/cn";

/**
 * The question F7 asks before caret browsing turns on, as Chrome's does,
 * until the person ticks "Don't ask again" as they turn it on. Cancel is
 * where the keys start.
 */
export function CaretDialog({
  open,
  onAnswer,
}: {
  readonly open: boolean;
  /** Turn it on, and whether to ask again next time; or `null` for Cancel. */
  readonly onAnswer: (answer: { readonly ask: boolean } | null) => void;
}) {
  const { t } = useI18n();
  const cancel = useRef<HTMLButtonElement>(null);
  const [dontAsk, setDontAsk] = useState(false);
  return (
    <AlertDialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onAnswer(null);
      }}
      onOpenChangeComplete={(next) => {
        if (!next) setDontAsk(false);
      }}
    >
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className={cn(dialogBackdrop, "z-50")} />
        <AlertDialog.Popup className={cn(alertPanel("sm"), "z-50")} initialFocus={cancel}>
          <AlertDialog.Title className={dialogTitle}>
            {t("desktopBrowser.caret.title")}
          </AlertDialog.Title>
          <AlertDialog.Description className={dialogDescription}>
            {t("desktopBrowser.caret.body")}
          </AlertDialog.Description>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={dontAsk} onCheckedChange={setDontAsk} />
            {t("desktopBrowser.caret.dontAsk")}
          </label>
          <div className={dialogActions}>
            <AlertDialog.Close ref={cancel} render={<Button />}>
              {t("desktopBrowser.caret.cancel")}
            </AlertDialog.Close>
            <Button variant="primary" onClick={() => onAnswer({ ask: !dontAsk })}>
              {t("desktopBrowser.caret.turnOn")}
            </Button>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
