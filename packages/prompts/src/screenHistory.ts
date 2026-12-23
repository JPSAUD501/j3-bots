// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SecureRandom } from "effect/crypto";
import * as DateTime from "effect/DateTime";
import type * as Effect from "effect/Effect";
import {
  EnvelopeWriter,
  screenRequestsLine,
  type ScreenRequestTold,
  type WriterClock,
  writeScreenRequest,
} from "./envelope.ts";
import { NONCE_BYTES, withFreshNonce } from "./nonce.ts";

/** The most characters what `read_screen_runs` answers renders to, as a room read's. */
export const SCREEN_HISTORY_LIMIT = 50_000;

/** A request on the user's screen, with the time on it that it was part of. */
export interface ScreenRequestRead extends ScreenRequestTold {
  readonly run: {
    readonly startedAt: DateTime.Utc;
    /** When the bot left the screen; null while it is still there. */
    readonly endedAt: DateTime.Utc | null;
  };
}

/** The result of `read_screen_runs` (decision 0192). Its times are given in the operator's zone, as an envelope's. */
export interface ScreenHistory extends WriterClock {
  /** Oldest first. */
  readonly requests: ReadonlyArray<ScreenRequestRead>;
  /** How many newer requests the bot skipped (`skip`). */
  readonly skipped: number;
  /** There are requests before those shown. */
  readonly more: boolean;
}

const write = (history: ScreenHistory, nonce: string) => {
  const w = new EnvelopeWriter(nonce, history);
  if (history.requests.length === 0) {
    w.line(
      history.skipped === 0
        ? "Your user never had you do anything on their screen."
        : "There is nothing before that.",
    );
  } else {
    w.line(
      `What your user asked of you on their own computer's screen, oldest first, each with what you did and said there. ${screenRequestsLine(history.requests)}`,
    );
    let from: number | null = null;
    for (const { run, ...request } of history.requests) {
      const started = DateTime.toEpochMillis(run.startedAt);
      if (started !== from) {
        w.line(
          run.endedAt === null
            ? `On their screen since ${w.time(run.startedAt)}, and still there:`
            : `On their screen from ${w.time(run.startedAt)} to ${w.time(run.endedAt)}:`,
        );
      }
      from = started;
      writeScreenRequest(w, request);
    }
    if (history.more) {
      w.line(
        `There are earlier ones: call again with \`skip\` ${history.skipped + history.requests.length}.`,
      );
    }
  }
  return { text: `${w.lines.join("\n")}\n`, nonceUses: w.dataBlocks * 2 };
};

const SIZING_NONCE = "0".repeat(NONCE_BYTES * 2);

/** Whether a history renders within {@link SCREEN_HISTORY_LIMIT}. */
export const screenHistoryFits = (history: ScreenHistory): boolean =>
  write(history, SIZING_NONCE).text.length <= SCREEN_HISTORY_LIMIT;

/** A history with a given nonce, twelve lowercase hex characters: for fixed renders only. */
export const renderScreenHistoryWithNonce = (history: ScreenHistory, nonce: string): string =>
  write(history, nonce).text;

/** A history as the bot reads it, with a nonce no content quotes. */
export const renderScreenHistory = (
  history: ScreenHistory,
): Effect.Effect<string, never, SecureRandom.SecureRandom> =>
  withFreshNonce((nonce) => write(history, nonce));
