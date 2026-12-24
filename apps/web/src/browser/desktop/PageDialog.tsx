// SPDX-License-Identifier: AGPL-3.0-or-later
import { Dialog } from "@base-ui/react/dialog";
import type { DesktopPageDialog } from "@j3-bots/desktop-bridge";
import type { KeyWith } from "@j3-bots/i18n";
import { type RefObject, useEffectEvent, useLayoutEffect, useRef } from "react";
import { useI18n } from "../../app/context";
import { Button } from "../../components/ui/button";
import {
  alertPanel,
  dialogActions,
  dialogBackdrop,
  dialogDescription,
  dialogTitle,
} from "../../components/ui/dialog";
import { cn } from "../../lib/cn";
import { useHeldWhileClosing } from "../../lib/useHeldWhileClosing";

/** What says yes to each: the page's own OK, or what is about to happen to the page. */
const ACCEPT: Readonly<Record<DesktopPageDialog["kind"], KeyWith>> = {
  alert: "desktopBrowser.dialog.ok",
  confirm: "desktopBrowser.dialog.ok",
  leave: "desktopBrowser.dialog.leave",
  reload: "desktopBrowser.dialog.reload",
};

/**
 * What the page in front waits for the person to answer, over that page
 * alone, as Chrome's: its alert or its confirm, under the name of the site
 * that speaks, or whether to leave it with work not saved. The tabs and the
 * toolbar stay in reach, of the keys and a screen reader too, so a page
 * cannot hold the window. The keys start on the answer that goes on, and
 * Escape, with the keys here, is the other.
 */
export function PageDialog({
  dialog,
  container,
  onAnswer,
  onKeysLeft,
  onGone,
}: {
  /** What the page in front asks now, or `null`: the last one asked leaves as any dialog does. */
  readonly dialog: DesktopPageDialog | null;
  /** The page's area, which it covers. */
  readonly container: HTMLElement;
  readonly onAnswer: (accept: boolean) => void;
  /** It was answered, here or by someone else, a bot or a phone, with the keys on it. */
  readonly onKeysLeft: () => void;
  /** It has left, and covers the page no more. */
  readonly onGone: () => void;
}) {
  const { held, closed } = useHeldWhileClosing(dialog);
  const popup = useRef<HTMLDivElement>(null);
  const open = dialog !== null;
  const answered = useEffectEvent(() => {
    if (popup.current?.contains(document.activeElement) === true) onKeysLeft();
  });
  useLayoutEffect(() => {
    if (!open) answered();
  }, [open]);
  return (
    <Dialog.Root
      open={open}
      modal={false}
      disablePointerDismissal
      onOpenChange={(next, details) => {
        if (next) return;
        const { event } = details;
        // Escape elsewhere in the window, as in the address, is for what has the keys there.
        if (
          details.reason === "escape-key" &&
          !(event.target instanceof Node && popup.current?.contains(event.target) === true)
        ) {
          details.cancel();
          details.allowPropagation();
          return;
        }
        onAnswer(false);
      }}
      onOpenChangeComplete={(next) => {
        if (next) return;
        closed();
        onGone();
      }}
    >
      <Dialog.Portal container={container}>
        <Dialog.Backdrop className={cn(dialogBackdrop, "absolute z-50")} />
        {held !== null && (
          <Asked popup={popup} dialog={held.value} onAccept={() => onAnswer(true)} />
        )}
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Asked({
  popup,
  dialog,
  onAccept,
}: {
  readonly popup: RefObject<HTMLDivElement | null>;
  readonly dialog: DesktopPageDialog;
  readonly onAccept: () => void;
}) {
  const { t } = useI18n();
  const accept = useRef<HTMLButtonElement>(null);
  const { id, kind, site, message } = dialog;
  const title =
    kind === "leave"
      ? t("desktopBrowser.dialog.leave.title")
      : kind === "reload"
        ? t("desktopBrowser.dialog.reload.title")
        : site === ""
          ? t(
              dialog.embedded
                ? "desktopBrowser.dialog.embeddedSays"
                : "desktopBrowser.dialog.pageSays",
            )
          : dialog.embedded
            ? t("desktopBrowser.dialog.frameSays", { site })
            : t("desktopBrowser.dialog.siteSays", { site });
  return (
    <Dialog.Popup
      ref={popup}
      role="alertdialog"
      initialFocus={accept}
      className={cn(
        alertPanel("sm"),
        "absolute top-4 z-50 max-h-[calc(100%-2*--spacing(4))] translate-y-0",
      )}
    >
      <Dialog.Title className={cn(dialogTitle, "wrap-anywhere")}>{title}</Dialog.Title>
      <Dialog.Description
        className={cn(
          dialogDescription,
          "min-h-[1lh] overflow-y-auto whitespace-pre-wrap wrap-anywhere select-text",
        )}
      >
        {kind === "leave" || kind === "reload" ? t("desktopBrowser.dialog.unsaved") : message}
      </Dialog.Description>
      <div className={dialogActions}>
        {kind !== "alert" && (
          <Dialog.Close render={<Button />}>{t("desktopBrowser.dialog.cancel")}</Dialog.Close>
        )}
        {/* One that takes the place of another in the open dialog has the keys on its answer too. */}
        <Button key={id} ref={accept} autoFocus variant="primary" onClick={onAccept}>
          {t(ACCEPT[kind])}
        </Button>
      </div>
    </Dialog.Popup>
  );
}
