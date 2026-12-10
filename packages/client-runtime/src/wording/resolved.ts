// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type ApprovalDecision,
  type ApprovalEntry,
  type BotAppDeleteEntry,
  type BrowserExtensionAskEntry,
  type BrowserHelpEntry,
  type BrowserHelpReason,
  cardQuestions,
  type ConnectorAskEntry,
  type ConnectorAuthEntry,
  type ConnectorInputEntry,
  type QuestionAnswers,
  type QuestionEntry,
  type SecretAskEntry,
  type SecretRequestEntry,
} from "@j3-bots/contracts";
import type { I18n, KeyWith } from "@j3-bots/i18n";
import { listFormat } from "../presentation/intl.ts";
import { extensionCardText } from "./extensions.ts";
import type { CardEntry } from "../presentation/eventLine.ts";

/**
 * A card the operator answered, or that ended without them, in one quiet
 * line: what came of it, and the place or the answer beside it, smaller.
 */
export interface ResolvedLine {
  /** What came of it: "Signed in to the account", "You declined Linear". */
  readonly text: string;
  /** Smaller beside it: the site the bot asked help on, the answer given; null with nothing to add. */
  readonly detail: string | null;
  /**
   * `done` when what the card asked for happened, `not-done` when it did
   * not: declined, expired, or past the bot. Neither is a failure: the bot
   * carries on either way.
   */
  readonly mark: "done" | "not-done";
}

const helped: Record<BrowserHelpReason, KeyWith<never>> = {
  login: "resolved.browserHelp.login",
  captcha: "resolved.browserHelp.captcha",
  "two-factor": "resolved.browserHelp.twoFactor",
  "qr-code": "resolved.browserHelp.qrCode",
  passkey: "resolved.browserHelp.passkey",
  other: "resolved.browserHelp.other",
};

const done = (text: string, detail: string | null = null): ResolvedLine => ({
  text,
  detail,
  mark: "done",
});
const notDone = (text: string, detail: string | null = null): ResolvedLine => ({
  text,
  detail,
  mark: "not-done",
});

/** What the operator answered to a card of one question, in a few words; null for several. */
function answerText(entry: QuestionEntry, answers: QuestionAnswers, i18n: I18n): string | null {
  const questions = cardQuestions(entry);
  const [question] = questions;
  if (questions.length > 1) return null;
  const answer = answers[question.id];
  if (answer === undefined) return null;
  const chosen = answer.optionIds.flatMap((id) => {
    const option = question.options.find((one) => one.id === id);
    return option === undefined ? [] : [option.label];
  });
  const said = answer.text?.trim() ?? "";
  const parts = said === "" ? chosen : [...chosen, said];
  return parts.length === 0 ? null : listFormat(i18n.locale, { type: "conjunction" }).format(parts);
}

/**
 * A card once it is settled, in one line (`ResolvedLine`), which the
 * conversation shows in place of the card; the card itself, as it closed, is
 * a tap away. Null for a card still waiting on the operator, and for one that
 * is never asked of them, a routine's track or a notice, which keeps its own
 * shape.
 */
export function resolvedLine(entry: CardEntry, i18n: I18n): ResolvedLine | null {
  switch (entry._tag) {
    case "browser-help":
      return browserHelpLine(entry, i18n);
    case "question":
      return questionLine(entry, i18n);
    case "approval":
      return approvalLine(entry, i18n);
    case "secret-request":
      return secretRequestLine(entry, i18n);
    case "secret-ask":
      return secretAskLine(entry, i18n);
    case "connector-auth":
      return connectorAuthLine(entry, i18n);
    case "connector-input":
      return connectorInputLine(entry, i18n);
    case "connector-ask":
      return connectorAskLine(entry, i18n);
    case "bot-app-delete":
      return appDeleteLine(entry, i18n);
    case "browser-extension":
      return extensionLine(entry, i18n);
    default:
      return null;
  }
}

function browserHelpLine(entry: BrowserHelpEntry, { t }: I18n): ResolvedLine | null {
  const { status, site } = entry;
  const where = site === "" ? null : site;
  switch (status._tag) {
    case "pending":
      return null;
    case "done":
      return done(t(helped[entry.reason]), where);
    case "declined":
      return notDone(t("resolved.browserHelp.declined"), where);
    case "expired":
      return notDone(
        t(status.cause === "tab-closed" ? "resolved.browserHelp.tabClosed" : "resolved.expired"),
        where,
      );
  }
}

function questionLine(entry: QuestionEntry, i18n: I18n): ResolvedLine | null {
  const { t } = i18n;
  switch (entry.status._tag) {
    case "pending":
      return null;
    case "answered":
      return done(t("resolved.question.answered"), answerText(entry, entry.status.answers, i18n));
    case "dismissed":
      return notDone(t("resolved.question.dismissed"));
    case "expired":
      return notDone(t("resolved.question.expired"));
    case "refused":
      return notDone(t("resolved.question.refused"));
  }
}

const decided: Record<ApprovalDecision, { readonly key: KeyWith<never>; readonly done: boolean }> =
  {
    "allow-once": { key: "approval.allowedOnce", done: true },
    "allow-session": { key: "approval.allowedSession", done: true },
    deny: { key: "approval.denied", done: false },
  };

function approvalLine(entry: ApprovalEntry, { t }: I18n): ResolvedLine | null {
  switch (entry.status._tag) {
    case "pending":
      return null;
    case "decided": {
      const { key, done: allowed } = decided[entry.status.decision];
      return allowed ? done(t(key)) : notDone(t(key));
    }
    case "expired":
      return notDone(t("resolved.expired"));
    case "refused":
      return notDone(t("resolved.approval.refused"));
  }
}

function secretRequestLine(entry: SecretRequestEntry, { t }: I18n): ResolvedLine | null {
  const { label } = entry;
  switch (entry.status) {
    case "pending":
      return null;
    case "provided":
      return done(t("resolved.secret.sent", { label }));
    case "declined":
      return notDone(t("resolved.secret.declined", { label }));
    case "expired":
      return notDone(t("resolved.secret.expired", { label }));
  }
}

function secretAskLine(entry: SecretAskEntry, { t }: I18n): ResolvedLine | null {
  const { name } = entry;
  switch (entry.status._tag) {
    case "pending":
      return null;
    case "saved":
      return done(t("resolved.secretAsk.saved", { name }));
    case "declined":
      return notDone(t("resolved.secretAsk.declined", { name }));
    case "expired":
      return notDone(t("resolved.secretAsk.expired", { name }));
  }
}

function connectorAuthLine(entry: ConnectorAuthEntry, { t }: I18n): ResolvedLine | null {
  const { name } = entry;
  switch (entry.status) {
    case "pending":
      return null;
    case "signed-in":
      return done(t("resolved.connectorAuth.signedIn", { name }));
    case "removed":
      return notDone(t("resolved.connectorAuth.removed", { name }));
  }
}

function connectorInputLine(entry: ConnectorInputEntry, { t }: I18n): ResolvedLine | null {
  const { name, status } = entry;
  switch (status._tag) {
    case "pending":
      return null;
    case "answered":
      return status.action === "accept"
        ? done(t("resolved.connectorInput.accept", { name }))
        : notDone(
            status.action === "decline"
              ? t("resolved.connectorInput.decline", { name })
              : t("resolved.connectorInput.cancel"),
          );
    case "expired":
      return notDone(t("resolved.connectorInput.expired"));
  }
}

function connectorAskLine(entry: ConnectorAskEntry, { t }: I18n): ResolvedLine | null {
  const { name } = entry;
  switch (entry.status._tag) {
    case "pending":
      return null;
    case "added":
      return done(t("resolved.connectorAsk.added", { name }));
    case "declined":
      return notDone(t("resolved.connectorAsk.declined", { name }));
    case "failed":
      return notDone(t("resolved.connectorAsk.failed", { name }));
    case "expired":
      return notDone(t("resolved.expired"));
  }
}

function appDeleteLine(entry: BotAppDeleteEntry, { t }: I18n): ResolvedLine | null {
  const { name } = entry.app;
  switch (entry.status) {
    case "pending":
      return null;
    case "deleted":
      return done(t("resolved.appDelete.deleted", { name }));
    case "declined":
      return notDone(t("resolved.appDelete.kept", { name }));
    case "withdrawn":
      return notDone(t("resolved.appDelete.withdrawn", { name }));
  }
}

function extensionLine(entry: BrowserExtensionAskEntry, { t, locale }: I18n): ResolvedLine | null {
  const { name } = extensionCardText(entry.extension, locale);
  const adding = entry.ask === "add";
  switch (entry.status) {
    case "pending":
      return null;
    case "done":
      return done(t(adding ? "resolved.extension.added" : "resolved.extension.removed", { name }));
    case "declined":
      return notDone(
        t(adding ? "resolved.extension.notAdded" : "resolved.extension.kept", { name }),
      );
    case "withdrawn":
      return notDone(t("resolved.extension.withdrawn", { name }));
  }
}
