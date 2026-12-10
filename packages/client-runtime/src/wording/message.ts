// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  MAX_ATTACHMENT_SIZE,
  MAX_ATTACHMENTS_PER_MESSAGE,
  MAX_INLINE_IMAGE_SIZE,
  MAX_INLINE_IMAGES_SIZE,
  MAX_MESSAGE_LENGTH,
  MAX_RECORDING_SIZE,
} from "@j3-bots/contracts";
import type { I18n, KeyWith } from "@j3-bots/i18n";
import { documentKind, type DocumentKind } from "../documents/kinds.ts";
import type { DocumentFacts } from "../documents/read.ts";
import type { FileProblem, MessageProblem } from "../files/limits.ts";
import { type IntentFailure, refusedWith } from "../intents/Actions.ts";
import type { OpeningHold } from "../presentation/engine.ts";
import { fileKind } from "../presentation/files.ts";
import type { DraftFile } from "../stores/Drafts.ts";
import type { MessageStatus } from "../stores/Conversations.ts";
import { timeInSentence, type TimeContext } from "./time.ts";
import { listFormat, numberFormat } from "../presentation/intl.ts";

const failedKeys = {
  rejected: "message.failed.rejected",
  unresolved: "message.failed.unresolved",
  stopped: "message.failed.stopped",
} as const satisfies Record<Extract<MessageStatus, { _tag: "failed" }>["reason"], KeyWith>;

const notSentKeys = {
  refused: "message.notSent.refused",
  "not-paired": "message.notSent.notPaired",
  unexpected: "message.notSent.unexpected",
} as const satisfies Record<IntentFailure["_tag"], KeyWith>;

/**
 * The ticks at the end of the operator's message, as a messaging app's
 * (decision 0182): a clock while this device waits for the server's answer,
 * one tick once the server has it, two once every recipient's session has
 * it, and two in the accent once every recipient's bot took it in. None on a
 * message that did not go, or was stopped: its line says why.
 */
export type DeliveryTicks = "sending" | "sent" | "received" | "read";

export function deliveryTicks(status: MessageStatus, submitting: boolean): DeliveryTicks | null {
  switch (status._tag) {
    case "sending":
      return "sending";
    case "unrecorded":
    case "queued":
      return "sent";
    case "delivered":
      return "received";
    case "read":
      return "read";
    case "failed":
      // A retry on its way is being sent again.
      return submitting ? "sending" : null;
    case "not-sent":
    case "cancelled":
      return null;
  }
}

const ticksKeys = {
  sending: "message.ticks.sending",
  sent: "message.ticks.sent",
  received: "message.ticks.received",
  read: "message.ticks.read",
} as const satisfies Record<DeliveryTicks, KeyWith>;

/**
 * What the ticks say to a screen reader and in a tooltip. In a room they
 * stand for every member the message woke, as a group's ticks do.
 */
export function deliveryTicksLabel(ticks: DeliveryTicks, room: boolean, { t }: I18n): string {
  if (room && ticks === "received") return t("message.ticks.receivedByAll");
  if (room && ticks === "read") return t("message.ticks.readByAll");
  return t(ticksKeys[ticks]);
}

/** The line under the operator's message, for what its ticks cannot say. */
const statusKey = (status: MessageStatus, submitting: boolean): KeyWith | null => {
  switch (status._tag) {
    case "sending":
    case "queued":
    case "delivered":
    case "read":
      return null;
    case "not-sent":
      // Too long for the bot's engine is the one refusal the client cannot foresee and the operator can act on.
      if (refusedWith(status.failure, "message-length")) return "message.notSent.tooLong";
      // A message it quotes moved, as a room's message after the room was deleted.
      if (refusedWith(status.failure, "quotes")) return "message.notSent.quotes";
      return notSentKeys[status.failure._tag];
    case "unrecorded":
      return "message.unrecorded";
    case "cancelled":
      return "message.cancelled";
    case "failed":
      // A retry on its way shows as its ticks, sending.
      return submitting ? null : failedKeys[status.reason];
  }
};

/** When a message behind the bot's hello goes, as what holds the hello says. */
const behindOpeningText = (hold: OpeningHold, ctx: TimeContext): string => {
  const { t } = ctx.i18n;
  if (hold._tag !== "limit") return t("message.waitingForModel");
  return hold.resetsAt === null
    ? t("message.waitingForReset")
    : t("message.waitingForResetAt", { when: timeInSentence(hold.resetsAt, ctx) });
};

/**
 * What a message mentions that the server refused it for, by name: in a room,
 * members who have left it; in a bot's conversation, bots and rooms it can no
 * longer mention there, as a room archived or left since the pick.
 */
export interface RefusedMentions {
  readonly _tag: "left-room" | "not-mentionable";
  readonly names: ReadonlyArray<string>;
}

/**
 * What the operator reads under their message, or null when its ticks say
 * it all. `submitting`: a retry is on its way. `refusedMentions`: what the
 * message mentions that the server refused it for, said in place of the
 * refusal. `openingHold`: what holds the bot's hello back (`openingHeld`),
 * which a message the server says waits behind it (`behindOpening`) waits
 * for too; any other waiting message has its one tick alone.
 */
export function deliveryLine(
  status: MessageStatus,
  {
    submitting,
    refusedMentions,
    openingHold,
  }: {
    readonly submitting: boolean;
    readonly refusedMentions: RefusedMentions | null;
    readonly openingHold: OpeningHold | null;
  },
  ctx: TimeContext,
): string | null {
  const { i18n } = ctx;
  if (status._tag === "not-sent" && refusedMentions !== null && refusedMentions.names.length > 0) {
    const { names } = refusedMentions;
    return i18n.plural(
      refusedMentions._tag === "left-room"
        ? "message.notSent.left"
        : "message.notSent.notMentionable",
      names.length,
      { names: listFormat(i18n.locale, { type: "conjunction" }).format(names) },
    );
  }
  if (status._tag === "queued" && status.behindOpening === true && openingHold !== null) {
    return behindOpeningText(openingHold, ctx);
  }
  const key = statusKey(status, submitting);
  return key === null ? null : i18n.t(key);
}

/**
 * A size in bytes, in the operator's language: "1.2 MB", or "178 bytes" and
 * "1 byte" in words, since the short unit for a byte is not plural ("178 byte").
 */
export function fileSize(bytes: number, locale: string): string {
  const units = ["byte", "kilobyte", "megabyte", "gigabyte"] as const;
  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit++;
  }
  return numberFormat(locale, {
    style: "unit",
    unit: units[unit],
    unitDisplay: unit === 0 ? "long" : "short",
    maximumFractionDigits: unit === 0 ? 0 : 1,
  }).format(value);
}

const documentKinds = {
  pdf: "document.kind.pdf",
  text: "document.kind.text",
  markdown: "document.kind.text",
  csv: "document.kind.csv",
  tsv: "document.kind.csv",
  sheet: "document.kind.sheet",
  word: "document.kind.word",
  slides: "document.kind.slides",
} as const satisfies Record<DocumentKind, KeyWith>;

/**
 * A file's kind and size under its name: a document's kind in words,
 * "Spreadsheet · 18 kB", and once it has been read what it holds, "PDF, 12
 * pages"; another file's type, "ZIP · 1.2 MB", or its size alone.
 */
export function fileDetail(
  file: { readonly name: string; readonly mediaType: string; readonly size: number },
  { t, plural, locale }: I18n,
  facts: DocumentFacts = { _tag: "none" },
): string {
  const size = fileSize(file.size, locale);
  const document = documentKind(file);
  if (document === null) {
    const kind = fileKind(file.mediaType);
    return kind === "" ? size : t("file.kindAndSize", { kind, size });
  }
  const kind = t(documentKinds[document]);
  const count = numberFormat(locale);
  switch (facts._tag) {
    case "none":
      return t("file.kindAndSize", { kind, size });
    case "pages":
      return plural("document.facts.pages", facts.count, { kind });
    case "sheets":
      return plural("document.facts.sheets", facts.count, { kind });
    case "slides":
      return plural("document.facts.slides", facts.count, { kind });
    case "rows":
      return facts.more
        ? t("document.facts.manyRows", { kind, count: count.format(facts.count) })
        : plural("document.facts.rows", facts.count, { kind });
  }
}

/** Why a file cannot go, in one sentence. */
export function fileProblemText(problem: FileProblem, { t, locale }: I18n): string {
  switch (problem) {
    case "empty":
      return t("composer.file.empty");
    case "too-large":
      return t("composer.file.tooLarge", { size: fileSize(MAX_ATTACHMENT_SIZE, locale) });
    case "image-too-large":
      return t("composer.file.imageTooLarge", { size: fileSize(MAX_INLINE_IMAGE_SIZE, locale) });
    case "images-too-large":
      return t("composer.file.imagesTooLarge", { size: fileSize(MAX_INLINE_IMAGES_SIZE, locale) });
    case "too-many":
      return t("composer.file.tooMany", { count: String(MAX_ATTACHMENTS_PER_MESSAGE) });
    case "name-too-long":
      return t("composer.file.nameTooLong");
    case "refused":
      return t("composer.file.refused");
    case "server-setup":
      return t("composer.file.serverSetup");
    case "recording-too-large":
      return t("composer.file.recordingTooLarge", { size: fileSize(MAX_RECORDING_SIZE, locale) });
    case "no-space":
      return t("composer.file.noSpace");
    case "unreadable":
      return t("composer.file.unreadable");
    case "not-paired":
      return t("composer.file.notPaired");
  }
}

/** Why the message cannot go as it is, in one sentence. */
export function messageProblemText(problem: MessageProblem, i18n: I18n): string {
  const { t, locale } = i18n;
  const count = numberFormat(locale);
  switch (problem) {
    case "too-long":
      return t("composer.tooLong", { count: count.format(MAX_MESSAGE_LENGTH) });
    case "too-many-files":
      return t("composer.tooManyFiles", { count: count.format(MAX_ATTACHMENTS_PER_MESSAGE) });
    case "empty-file":
      return t("composer.filesProblem", { reason: fileProblemText("empty", i18n) });
    case "image-too-large":
    case "images-too-large":
      return t("composer.filesProblem", { reason: fileProblemText(problem, i18n) });
  }
}

/**
 * How a file in the draft fares, beside its name. `progress`: whether this
 * device can tell how much of an upload has gone; without it, an upload only
 * says it is under way.
 */
export function draftFileDetail(
  file: DraftFile,
  i18n: I18n,
  { progress }: { readonly progress: boolean },
): string {
  const { t, locale } = i18n;
  switch (file._tag) {
    case "uploading":
      if (file.transcribing !== undefined) {
        return t("composer.file.transcribing", {
          percent: numberFormat(locale, { style: "percent" }).format(file.transcribing),
        });
      }
      return progress
        ? t("composer.file.uploading", {
            percent: numberFormat(locale, { style: "percent" }).format(
              file.size === 0 ? 0 : file.sent / file.size,
            ),
          })
        : t("composer.file.uploadingUnmeasured");
    case "ready":
      return fileSize(file.attachment.size, locale);
    case "failed":
      return fileProblemText(file.problem, i18n);
  }
}
