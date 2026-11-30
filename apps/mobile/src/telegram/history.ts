// SPDX-License-Identifier: AGPL-3.0-or-later
import type { TimelineItem } from "@j3-bots/client-runtime/presentation";
import type { EntryId, TelegramSummary, TelegramUsername } from "@j3-bots/contracts";

// A bot's Telegram conversation as the app shows it: read here, written in
// Telegram (decision 0133).

/** What a message's menu offers in a bot's Telegram conversation. */
export type HistoryAction = "reply-in-app" | "copy" | "open-in-telegram";

/**
 * What a long press on one of its messages offers, in order: Reply in app,
 * which takes it over to the bot's conversation in the app; Copy, for a
 * message with words; Open in Telegram, while the bot's Telegram bot is
 * known. Never React or Edit: nothing goes into Telegram from the app.
 */
export const historyActions = (
  message: { readonly text: string },
  username: TelegramUsername | null,
): ReadonlyArray<HistoryAction> => {
  const actions: Array<HistoryAction> = ["reply-in-app"];
  if (message.text.trim() !== "") actions.push("copy");
  if (username !== null) actions.push("open-in-telegram");
  return actions;
};

/**
 * Why nothing reaches the bot in Telegram now, as the history says over it:
 * the person blocked it, which only they undo there, first; then how its
 * token fares. Null while it works, or once it is off Telegram.
 */
export type Stopped = Exclude<TelegramSummary["state"], "active"> | "blocked";

export const stoppedBy = (summary: TelegramSummary | null): Stopped | null => {
  if (summary === null) return null;
  if (summary.blocked) return "blocked";
  return summary.state === "active" ? null : summary.state;
};

/** Whether a row is a card waiting for the person's answer, which answering here closes in Telegram too. */
export const waitsForAnswer = (row: TimelineItem): boolean => {
  if (row.kind !== "card" || !("status" in row.entry)) return false;
  const { status } = row.entry;
  // Some cards' statuses are words, the others tagged.
  return (typeof status === "string" ? status : status._tag) === "pending";
};

/**
 * The bot's message a row shows, when Telegram refused it for good
 * (`TelegramSummary.undelivered`): the history says so under it, and offers
 * to send it again. Null for any other row.
 */
export const notReached = (row: TimelineItem, summary: TelegramSummary | null): EntryId | null =>
  row.kind === "message" &&
  row.message._tag === "message" &&
  summary?.undelivered.includes(row.message.id) === true
    ? row.message.id
    : null;
