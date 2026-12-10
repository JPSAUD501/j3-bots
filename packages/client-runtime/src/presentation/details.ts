// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BotAppSummary, BotId, NoticeEntry, Routine } from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";

/** How many rows a list in the details shows before its See all (decision 0186). */
export const DETAILS_ROWS = 3;

/** The first rows of a list, and how many it holds when some are left for its See all. */
export interface Shortlist<T> {
  readonly rows: ReadonlyArray<T>;
  /** The whole list's length when it holds more than `rows`; null when nothing is left out. */
  readonly all: number | null;
}

/** The rows a list in the details shows, at most `DETAILS_ROWS`, the first of `items`. */
export const shortlist = <T>(items: ReadonlyArray<T>): Shortlist<T> =>
  items.length > DETAILS_ROWS
    ? { rows: items.slice(0, DETAILS_ROWS), all: items.length }
    : { rows: items, all: null };

const nextRun = (routine: Routine): number =>
  routine.nextRunAt === null ? Number.POSITIVE_INFINITY : DateTime.toEpochMillis(routine.nextRunAt);

/**
 * A bot's routines as its details list them: those that run on their own
 * first, the soonest next run first and those with none after, then the
 * paused ones, in the order they came.
 */
export const routinesInDetails = (routines: ReadonlyArray<Routine>): ReadonlyArray<Routine> =>
  routines.toSorted((a, b) =>
    a.enabled !== b.enabled ? (a.enabled ? -1 : 1) : a.enabled ? nextRun(a) - nextRun(b) : 0,
  );

/**
 * The apps a bot made as its details list them: as the library has them,
 * most recently published first, with the archived ones after the rest.
 */
export const appsInDetails = (apps: ReadonlyArray<BotAppSummary>): ReadonlyArray<BotAppSummary> =>
  apps.toSorted((a, b) => (a.archived === b.archived ? 0 : a.archived ? 1 : -1));

/**
 * The bot whose settings a notice tells the operator to change, and which
 * the notice therefore opens; null for a notice that names no setting.
 * `conversationBot` is the bot whose conversation shows the notice, null in
 * a room, where only a member's refused mode names a bot.
 */
export function noticeSettingsBot(
  notice: NoticeEntry["notice"],
  conversationBot: BotId | null,
): BotId | null {
  switch (notice._tag) {
    case "member-mode-refused":
      return notice.botId;
    case "session-not-ready":
    case "permission-mode-refused":
      return conversationBot;
    case "asks-before-acting":
      // Only in Auto may another model or mode end it; Full access is the machine's to allow.
      return notice.permissionMode === "auto" ? conversationBot : null;
    default:
      return null;
  }
}
