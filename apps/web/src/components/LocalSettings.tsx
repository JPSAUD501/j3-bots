// SPDX-License-Identifier: AGPL-3.0-or-later
import { Dialog } from "@base-ui/react/dialog";
import { timeInSentence } from "@j3-bots/client-runtime/wording";
import {
  EXPORT_PASSPHRASE_MIN_LENGTH,
  type LocalExportResult,
  type MovedAway,
  type UseThisComputerResult,
} from "@j3-bots/desktop-bridge";
import * as Redacted from "effect/Redacted";
import { useId, useState } from "react";
import { useI18n, usePresentation } from "../app/context";
import { cn } from "../lib/cn";
import { DeleteLocalData, failureOf, type UseFailure } from "./LocalMode";
import { Button } from "./ui/button";
import { Confirm } from "./ui/confirm";
import { alertPanel, dialogBackdrop, dialogTitle } from "./ui/dialog";
import { lineField } from "./ui/field";

// What only Settings shows of where the bots live, in the desktop app, apart
// from the first screens (./LocalMode.tsx), which the app loads at once.

/**
 * Leaves the server for this computer, once the operator confirms: the app
 * forgets the server and this device's sign-in there, as changing server
 * does, and runs the bots here.
 */
export function UseThisComputer({
  address,
  onUse,
}: {
  readonly address: string;
  readonly onUse: () => Promise<UseThisComputerResult | null>;
}) {
  const { t } = useI18n();
  const [state, setState] = useState<"idle" | "pending" | UseFailure>("idle");
  const pending = state === "pending";
  return (
    <div className="flex flex-col items-start gap-1.5">
      <Confirm
        trigger={<Button size="sm" variant="secondary" aria-disabled={pending} />}
        busy={pending}
        title={t("settings.where.useThisComputer.title")}
        body={t("settings.where.useThisComputer.body", { address })}
        cancel={t("server.change.cancel")}
        confirm={t("where.thisComputer")}
        onConfirm={() => {
          setState("pending");
          void onUse().then((answer) => setState(failureOf(answer) ?? "pending"));
        }}
      >
        {pending ? t("where.thisComputer.pending") : t("where.thisComputer")}
      </Confirm>
      <p role="alert" className="text-xs text-pretty break-words text-blocked empty:hidden">
        {typeof state === "object" ? (
          <>
            {state.reason}
            <span className="mt-0.5 block text-muted-foreground">{state.fix}</span>
          </>
        ) : state === "failed" ? (
          t("where.thisComputer.failed")
        ) : state === "unavailable" ? (
          t("where.thisComputer.unavailable")
        ) : null}
      </p>
    </div>
  );
}

/** How moving the bots stands: nothing asked yet, under way, or failed, with the export's own words. */
type MoveState =
  | { readonly _tag: "idle" }
  | { readonly _tag: "pending" }
  | { readonly _tag: "failed"; readonly reason: string | null }
  | { readonly _tag: "refused"; readonly reason: "taken" | "inside-data" };

/** What the two passphrases say is wrong, once the operator asked to export. */
type PassphraseProblem = "too-short" | "differ";

const passphraseProblem = (passphrase: string, again: string): PassphraseProblem | null =>
  passphrase.length < EXPORT_PASSPHRASE_MIN_LENGTH
    ? "too-short"
    : passphrase !== again
      ? "differ"
      : null;

/**
 * Moves the bots on this computer to another server: a dialog that says what
 * the file holds and what stays behind, and asks for the passphrase its
 * secrets are sealed under, twice, with the line that it cannot be
 * recovered. The app then asks where to save the file and writes it.
 */
export function MoveToAnotherServer({
  onMove,
}: {
  /** Resolves with the app's answer; once it exported, the app loads the page again. */
  readonly onMove: (passphrase: Redacted.Redacted<string>) => Promise<LocalExportResult | null>;
}) {
  const { t } = useI18n();
  const titleId = useId();
  const passphraseId = useId();
  const hintId = useId();
  const againId = useId();
  const problemId = useId();
  const [open, setOpen] = useState(false);
  const [passphrase, setPassphrase] = useState("");
  const [again, setAgain] = useState("");
  const [checked, setChecked] = useState(false);
  const [state, setState] = useState<MoveState>({ _tag: "idle" });
  const pending = state._tag === "pending";
  const problem = checked ? passphraseProblem(passphrase, again) : null;
  const close = () => {
    setOpen(false);
    setPassphrase("");
    setAgain("");
    setChecked(false);
    setState({ _tag: "idle" });
  };
  const submit = () => {
    setChecked(true);
    if (pending || passphraseProblem(passphrase, again) !== null) return;
    setState({ _tag: "pending" });
    void onMove(Redacted.make(passphrase)).then((answer) => {
      // Once it exported, the app loads the page again: only the rest is shown here.
      if (answer?._tag === "exported") return;
      setState(
        answer?._tag === "cancelled"
          ? { _tag: "idle" }
          : answer?._tag === "refused"
            ? { _tag: "refused", reason: answer.reason }
            : {
                _tag: "failed",
                reason: answer?._tag === "failed" ? (answer.reason ?? null) : null,
              },
      );
    });
  };
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (next) setOpen(true);
        else if (!pending) close();
      }}
    >
      <Dialog.Trigger render={<Button size="sm" variant="secondary" />}>
        {t("local.move")}
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Backdrop className={dialogBackdrop} />
        <Dialog.Popup aria-labelledby={titleId} className={cn(alertPanel("md"), "gap-3")}>
          <Dialog.Title id={titleId} className={dialogTitle}>
            {t("local.move.title")}
          </Dialog.Title>
          <Dialog.Description className="text-sm text-muted-foreground">
            {t("local.move.body")}
          </Dialog.Description>
          <p className="text-sm text-muted-foreground">{t("local.move.stays")}</p>
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            <div className="flex flex-col gap-1">
              <label htmlFor={passphraseId} className="text-xs">
                {t("local.move.passphrase")}
              </label>
              <input
                id={passphraseId}
                type="password"
                className={lineField}
                value={passphrase}
                readOnly={pending}
                autoComplete="new-password"
                aria-describedby={`${hintId} ${problemId}`}
                aria-invalid={problem === "too-short"}
                onChange={(event) => setPassphrase(event.currentTarget.value)}
              />
              <p id={hintId} className="text-2xs text-muted-foreground">
                {t("local.move.passphrase.hint", { min: EXPORT_PASSPHRASE_MIN_LENGTH })}
              </p>
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor={againId} className="text-xs">
                {t("local.move.passphrase.again")}
              </label>
              <input
                id={againId}
                type="password"
                className={lineField}
                value={again}
                readOnly={pending}
                autoComplete="new-password"
                aria-describedby={problemId}
                aria-invalid={problem === "differ"}
                onChange={(event) => setAgain(event.currentTarget.value)}
              />
            </div>
            <p className="text-sm font-medium">{t("local.move.unrecoverable")}</p>
            <p
              id={problemId}
              role="alert"
              className="text-xs text-pretty break-words text-blocked empty:hidden"
            >
              {problem === "too-short"
                ? t("local.move.tooShort", { min: EXPORT_PASSPHRASE_MIN_LENGTH })
                : problem === "differ"
                  ? t("local.move.differ")
                  : state._tag === "refused"
                    ? t(state.reason === "taken" ? "local.move.taken" : "local.move.insideData")
                    : state._tag === "failed"
                      ? state.reason === null
                        ? t("local.move.failed")
                        : `${t("local.move.failed")} ${state.reason}`
                      : null}
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" aria-disabled={pending} onClick={pending ? undefined : close}>
                {t("local.move.cancel")}
              </Button>
              <Button type="submit" variant="primary" aria-disabled={pending}>
                {pending ? t("local.move.pending") : t("local.move.submit")}
              </Button>
            </div>
          </form>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/**
 * In Settings, once the page runs on another server: the bots that moved
 * from this computer left their data here, and a way to delete it.
 */
export function LeftHere({
  moved,
  onDelete,
}: {
  readonly moved: MovedAway;
  readonly onDelete: () => Promise<boolean>;
}) {
  const ctx = usePresentation();
  return (
    <div className="flex flex-col items-start gap-2">
      <p className="text-2xs text-pretty text-muted-foreground">
        {ctx.i18n.t("local.moved.leftHere", { when: timeInSentence(moved.at, ctx) })}
      </p>
      <DeleteLocalData secretsLeftOut={moved.leftOut.secrets !== undefined} onDelete={onDelete} />
    </div>
  );
}
