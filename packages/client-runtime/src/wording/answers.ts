// SPDX-License-Identifier: AGPL-3.0-or-later
import type { I18n } from "@j3-bots/i18n";
import { type IntentResult, refusedWith } from "../intents/Actions.ts";

/**
 * What the person is told when their answer to a card did not take, or null
 * when there is nothing to tell: it took, the card had closed another way,
 * which it shows, or this device is no longer signed in, which its whole
 * screen shows. An answer that did not take leaves the card open.
 */
export const cardFailureText = (result: IntentResult, { t }: I18n): string | null => {
  if (result._tag === "done" || result.failure._tag === "not-paired") return null;
  if (refusedWith(result, "card-closed")) return null;
  if (refusedWith(result, "answer-length")) return t("question.tooLong");
  if (refusedWith(result, "connector-input")) return t("connectorInput.refused");
  if (refusedWith(result, "answer")) return t("card.refused");
  return t("card.answerFailed");
};

/** As `cardFailureText`, for a message sent again or a turn run again; one that goes on already shows so. */
export const retryFailureText = (result: IntentResult, { t }: I18n): string | null =>
  result._tag === "done" ||
  result.failure._tag === "not-paired" ||
  refusedWith(result, "not-retryable")
    ? null
    : t("retry.failed");

/** What the person is told when a routine they turned on or off is as it was. */
export const routineSwitchFailureText = (
  result: IntentResult,
  { name, enabled }: { readonly name: string; readonly enabled: boolean },
  { t }: I18n,
): string | null => {
  if (result._tag === "done" || result.failure._tag === "not-paired") return null;
  if (refusedWith(result, "watches-full")) return t("routine.resumeWatchesFull", { name });
  return t(enabled ? "routine.resumeFailed" : "routine.pauseFailed", { name });
};
