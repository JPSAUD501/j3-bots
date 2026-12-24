// SPDX-License-Identifier: AGPL-3.0-or-later
import { AlertDialog } from "@base-ui/react/alert-dialog";
import { useState, type ReactElement, type ReactNode } from "react";
import { cn } from "../../lib/cn";
import { useHeldWhileClosing } from "../../lib/useHeldWhileClosing";
import { Button } from "./button";
import {
  alertPanel,
  dialogActions,
  dialogBackdrop,
  dialogDescription,
  dialogTitle,
} from "./dialog";

interface ConfirmProps {
  /** The button that opens the question, as an element to render the trigger with. */
  readonly trigger: ReactElement;
  /** The trigger's text. */
  readonly children: ReactNode;
  readonly title: string;
  readonly body: string;
  readonly cancel: string;
  readonly confirm: string;
  readonly onConfirm: () => void;
  /** The confirmed action is under way: the trigger opens nothing until it ends. */
  readonly busy?: boolean;
}

interface Question {
  readonly title: string;
  readonly body: string;
  readonly cancel: string;
  readonly confirm: string;
  /** `destructive` for what cannot be undone; `primary` for a change the operator can make again. */
  readonly tone?: "destructive" | "primary";
}

interface ConfirmDialogProps extends Question {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onConfirm: () => void;
}

/** What the question says and its two answers. */
function QuestionBody({
  title,
  body,
  cancel,
  confirm,
  onConfirm,
  tone = "destructive",
}: Question & { readonly onConfirm: () => void }) {
  return (
    <>
      <AlertDialog.Title className={dialogTitle}>{title}</AlertDialog.Title>
      <AlertDialog.Description className={dialogDescription}>{body}</AlertDialog.Description>
      <div className={dialogActions}>
        <AlertDialog.Close render={<Button />}>{cancel}</AlertDialog.Close>
        <AlertDialog.Close render={<Button variant={tone} />} onClick={onConfirm}>
          {confirm}
        </AlertDialog.Close>
      </div>
    </>
  );
}

/**
 * The question `Confirm` asks, opened by its owner rather than a trigger of
 * its own: from a menu row, which closes as the question opens.
 */
export function ConfirmDialog({ open, onOpenChange, ...question }: ConfirmDialogProps) {
  return (
    <AlertDialog.Root open={open} onOpenChange={onOpenChange}>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className={cn(dialogBackdrop, "z-50")} />
        <AlertDialog.Popup className={cn(alertPanel("sm"), "z-50")}>
          <QuestionBody {...question} />
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

/**
 * The question before `about` goes, asked by what stays: the screen it was
 * shown on goes at once, and the question still closes as any other does.
 * `children` are its words and its answers. An answer runs through `answer`,
 * which takes one per opening: the buttons still press while it fades out.
 * `focusAfter` is what takes the focus then, as the button that asked went too.
 */
export function RemovalDialog<T>({
  about,
  size = "sm",
  onClose,
  focusAfter,
  children,
}: {
  /** What would go; null while nothing is asked. */
  readonly about: T | null;
  readonly size?: "sm" | "md";
  readonly onClose: () => void;
  readonly focusAfter: () => HTMLElement | null;
  readonly children: (about: T, answer: (run: () => void) => void) => ReactNode;
}) {
  const { held, closed } = useHeldWhileClosing(about);
  const open = about !== null;
  const [asked, setAsked] = useState({ open, answered: false });
  // An answer is forgotten as the next question opens, not as this one closes:
  // Base UI asks for `finalFocus` only after `onOpenChangeComplete`.
  if (open !== asked.open) setAsked({ open, answered: !open && asked.answered });
  const answer = (run: () => void) => {
    if (!open) return;
    setAsked({ open, answered: true });
    run();
  };
  return (
    <AlertDialog.Root
      open={open}
      onOpenChange={(opening) => {
        if (!opening) onClose();
      }}
      onOpenChangeComplete={(opened) => {
        if (!opened) closed();
      }}
    >
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className={cn(dialogBackdrop, "z-50")} />
        <AlertDialog.Popup
          className={cn(alertPanel(size), "z-50")}
          finalFocus={() => (asked.answered ? focusAfter() : true)}
        >
          {held !== null && children(held.value, answer)}
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

/** `Confirm`'s question before `about` goes, as a `RemovalDialog`. */
export function ConfirmRemoval<T>({
  question,
  onConfirm,
  ...dialog
}: {
  readonly about: T | null;
  readonly question: (about: T) => Question;
  readonly onConfirm: (about: T) => void;
  readonly onClose: () => void;
  readonly focusAfter: () => HTMLElement | null;
}) {
  return (
    <RemovalDialog {...dialog}>
      {(about, answer) => (
        <QuestionBody {...question(about)} onConfirm={() => answer(() => onConfirm(about))} />
      )}
    </RemovalDialog>
  );
}

/**
 * Asks before something that cannot be undone, naming what goes and what
 * stays. Cancel is where focus starts; the action runs only once confirmed.
 */
export function Confirm({
  trigger,
  children,
  title,
  body,
  cancel,
  confirm,
  onConfirm,
  busy = false,
}: ConfirmProps) {
  const [open, setOpen] = useState(false);
  return (
    <AlertDialog.Root open={open} onOpenChange={(next) => setOpen(next && !busy)}>
      <AlertDialog.Trigger render={trigger}>{children}</AlertDialog.Trigger>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className={cn(dialogBackdrop, "z-50")} />
        <AlertDialog.Popup className={cn(alertPanel("sm"), "z-50")}>
          <QuestionBody
            title={title}
            body={body}
            cancel={cancel}
            confirm={confirm}
            onConfirm={onConfirm}
          />
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
