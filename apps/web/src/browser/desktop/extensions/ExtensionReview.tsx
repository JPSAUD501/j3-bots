// SPDX-License-Identifier: AGPL-3.0-or-later
import type { DesktopBrowserCommand } from "@j3-bots/desktop-bridge";
import type { ExtensionReview } from "@j3-bots/desktop-bridge/extensions";
import { AlertDialog } from "@base-ui/react/alert-dialog";
import { PuzzleIcon } from "lucide-react";
import { useState } from "react";
import { useI18n } from "../../../app/context";
import { cn } from "../../../lib/cn";
import { Button } from "../../../components/ui/button";
import { alertDialog, dialogBackdrop, dialogTitle } from "../../../components/ui/dialog";
import { useExtensionWords } from "./words";

// The question before an extension from the Chrome Web Store is added
// (decision 0129), over the browser's window: what it is, where it comes
// from and what it could reach, read from its own package. Nothing is added
// until the person says yes; closing the question says no.

export function ExtensionReviewDialog({
  review,
  command,
}: {
  readonly review: ExtensionReview | null;
  readonly command: (command: DesktopBrowserCommand) => void;
}) {
  const { t } = useI18n();
  const words = useExtensionWords();
  // The last one asked about, which the question keeps showing as it closes.
  const [last, setLast] = useState(review);
  if (review !== null && review !== last) setLast(review);
  const shown = review ?? last;
  const answer = (add: boolean) => {
    if (review !== null) command({ _tag: "answerReview", extension: review.id, add });
  };
  const asks = shown === null ? null : words.asks(shown);
  const missing = shown === null ? [] : words.missing(shown);
  return (
    <AlertDialog.Root open={review !== null} onOpenChange={(open) => !open && answer(false)}>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className={cn(dialogBackdrop, "z-50")} />
        <AlertDialog.Popup className={cn(alertDialog, "z-50 max-w-md gap-3 p-5")}>
          {shown !== null && (
            <>
              <div className="flex items-start gap-3">
                {shown.icon === null ? (
                  <PuzzleIcon
                    aria-hidden
                    className="mt-0.5 size-10 shrink-0 text-muted-foreground"
                  />
                ) : (
                  <img alt="" src={shown.icon} className="mt-0.5 size-10 shrink-0" />
                )}
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <AlertDialog.Title className={dialogTitle}>
                    {t("desktopBrowser.extensions.review.title", { name: shown.name })}
                  </AlertDialog.Title>
                  <p className="text-xs text-muted-foreground">
                    {t("desktopBrowser.extensions.review.from", { version: shown.version })}
                  </p>
                </div>
              </div>
              <AlertDialog.Description className="flex flex-col gap-2 text-sm">
                {shown.description !== "" && (
                  <span className="text-muted-foreground">{shown.description}</span>
                )}
                <span className="flex flex-col gap-0.5">
                  <span>{words.sites(shown)}</span>
                  {asks !== null && <span>{asks}</span>}
                  {missing.map((sentence) => (
                    <span key={sentence} className="text-muted-foreground">
                      {sentence}
                    </span>
                  ))}
                </span>
              </AlertDialog.Description>
              <div className="mt-1 flex flex-wrap justify-end gap-2">
                <AlertDialog.Close render={<Button />}>
                  {t("desktopBrowser.extensions.cancel")}
                </AlertDialog.Close>
                <Button variant="primary" onClick={() => answer(true)}>
                  {t("desktopBrowser.extensions.review.add")}
                </Button>
              </div>
            </>
          )}
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
