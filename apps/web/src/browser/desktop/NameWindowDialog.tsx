// SPDX-License-Identifier: AGPL-3.0-or-later
import { Dialog } from "@base-ui/react/dialog";
import { type DesktopBrowserCommand, MAX_WINDOW_NAME } from "@j3-bots/desktop-bridge";
import { useId, useState } from "react";
import { useI18n } from "../../app/context";
import { Button } from "../../components/ui/button";
import { alertPanel, dialogBackdrop, dialogTitle } from "../../components/ui/dialog";
import { lineField } from "../../components/ui/field";
import { useHeldWhileClosing } from "../../lib/useHeldWhileClosing";

// Chrome's "Name window": the name the window goes by on the screen, in the
// system's list of windows and in the browser's own lists of its windows.
// Saved empty, the window goes by its tab in front again.

export function NameWindowDialog({
  name,
  onClose,
  command,
}: {
  /** The window's name now while the dialog is open; `null` while it is closed. */
  readonly name: string | null;
  readonly onClose: () => void;
  readonly command: (command: DesktopBrowserCommand) => void;
}) {
  const titleId = useId();
  const { held, closed } = useHeldWhileClosing(name);
  return (
    <Dialog.Root
      open={name !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      onOpenChangeComplete={(open) => {
        if (!open) closed();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className={dialogBackdrop} />
        <Dialog.Popup aria-labelledby={titleId} className={alertPanel("sm")}>
          {held !== null && (
            <Form
              key={held.opening}
              name={held.value}
              titleId={titleId}
              onDone={(chosen) => {
                command({ _tag: "nameWindow", name: chosen });
                onClose();
              }}
            />
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Form({
  name,
  titleId,
  onDone,
}: {
  readonly name: string;
  readonly titleId: string;
  readonly onDone: (name: string) => void;
}) {
  const { t } = useI18n();
  const fieldId = useId();
  const [typed, setTyped] = useState(name);
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        onDone(typed.trim());
      }}
    >
      <Dialog.Title id={titleId} className={dialogTitle}>
        {t("desktopBrowser.nameWindow.title")}
      </Dialog.Title>
      <input
        id={fieldId}
        className={lineField}
        value={typed}
        maxLength={MAX_WINDOW_NAME}
        aria-labelledby={titleId}
        onChange={(event) => setTyped(event.currentTarget.value)}
        onFocus={(event) => event.currentTarget.select()}
        autoFocus
      />
      <div className="flex justify-end gap-2">
        <Dialog.Close render={<Button type="button" />}>
          {t("desktopBrowser.nameWindow.cancel")}
        </Dialog.Close>
        <Button type="submit" variant="primary">
          {t("desktopBrowser.nameWindow.save")}
        </Button>
      </div>
    </form>
  );
}
