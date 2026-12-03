// SPDX-License-Identifier: AGPL-3.0-or-later
import { Dialog } from "@base-ui/react/dialog";
import type { Bot, EngineStatus } from "@j3-bots/contracts";
import { useId } from "react";
import { useI18n } from "../app/context";
import type { ModelStars } from "./modelStars";
import { type NewBot, NewBotForm } from "./NewBotForm";
import { alertPanel, dialogBackdrop, DialogPortal, dialogTitle } from "./ui/dialog";
import { cn } from "../lib/cn";

interface NewBotDialogProps {
  /** Every bot there is: the form offers the look they use least. */
  readonly bots: ReadonlyArray<Bot>;
  /** Where the models the bot can run on come from; null until the server reported it. */
  readonly engine: EngineStatus | null;
  readonly stars: ModelStars | null;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Resolves once the bot exists; the dialog then closes and its conversation opens. */
  readonly onCreate: (bot: NewBot) => Promise<void>;
  /** Whether a name or title is typed and not created yet. Held by the owner, which keeps such a form open. */
  readonly onUnsavedChange: (unsaved: boolean) => void;
}

/** A name, a title, a look, and whether the bot is primary or behind the scenes. The bot asks the rest itself. */
export function NewBotDialog({
  bots,
  engine,
  stars,
  open,
  onOpenChange,
  onCreate,
  onUnsavedChange,
}: NewBotDialogProps) {
  const { t } = useI18n();
  const titleId = useId();
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <DialogPortal>
        <Dialog.Backdrop className={dialogBackdrop} />
        <Dialog.Popup aria-labelledby={titleId} className={cn(alertPanel("md"), "gap-3")}>
          <Dialog.Title id={titleId} className={dialogTitle}>
            {t("newBot.title")}
          </Dialog.Title>
          <Dialog.Description className="text-sm text-muted-foreground">
            {t("newBot.body")}
          </Dialog.Description>
          {/* Mounted with the popup, so each opening starts empty. */}
          <NewBotForm
            bots={bots}
            engine={engine}
            stars={stars}
            onCreate={onCreate}
            onCancel={() => onOpenChange(false)}
            onUnsavedChange={onUnsavedChange}
          />
        </Dialog.Popup>
      </DialogPortal>
    </Dialog.Root>
  );
}
