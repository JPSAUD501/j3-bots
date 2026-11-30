// SPDX-License-Identifier: AGPL-3.0-or-later
import { COMPUTER_OUTPUT_LENGTH, COMPUTER_OUTPUT_PIECE } from "@j3-bots/contracts";

// What a command a bot runs on this computer wrote (decision 0143): its
// start and its end for the bot, and while it runs, the newest of it for the
// person, on the step's progress line.

/** The line that stands where a long output's middle was left out; its longest form. */
const leftOut = (count: number) => `\n… ${count} characters left out …\n`;
const LEFT_OUT_ROOM = leftOut(Number.MAX_SAFE_INTEGER).length;

/** Whether the code unit at `at` is the second half of a character written in two. */
const lowSurrogateAt = (text: string, at: number) => {
  const unit = text.charCodeAt(at);
  return unit >= 0xdc00 && unit <= 0xdfff;
};

/** The first `count` code units of `text`, one fewer when that would split a character. */
const startOf = (text: string, count: number) =>
  count > 0 && count < text.length && lowSurrogateAt(text, count)
    ? text.slice(0, count - 1)
    : text.slice(0, count);

/** The last `count` code units of `text`, one fewer when that would split a character. */
const endOf = (text: string, count: number) => {
  if (count >= text.length) return text;
  const from = text.length - count;
  return lowSurrogateAt(text, from) ? text.slice(from + 1) : text.slice(from);
};

/** What a command wrote, as the bot reads it, and whether its middle was left out. */
export interface Captured {
  readonly output: string;
  readonly cut: boolean;
}

/**
 * Keeps what a command writes, as it comes: its start and its end, each half
 * of `limit` less the line that says how much was left out between them, so
 * that the whole is never longer than `limit`.
 */
export const makeCapture = (limit: number = COMPUTER_OUTPUT_LENGTH) => {
  const half = Math.floor((limit - LEFT_OUT_ROOM) / 2);
  let head = "";
  let tail = "";
  let skipped = 0;
  return {
    add: (text: string) => {
      // Once anything went to the end, the start is complete: nothing later goes before it.
      const taken = tail === "" ? startOf(text, half - head.length) : "";
      head += taken;
      const rest = text.slice(taken.length);
      if (rest === "") return;
      tail += rest;
      if (tail.length > half) {
        const kept = endOf(tail, half);
        skipped += tail.length - kept.length;
        tail = kept;
      }
    },
    captured: (): Captured =>
      skipped === 0
        ? { output: head + tail, cut: false }
        : { output: head + leftOut(skipped) + tail, cut: true },
  };
};

/**
 * What a running command wrote since its last piece, as one piece for the
 * person to see: the newest of it, at most `COMPUTER_OUTPUT_PIECE`, or null
 * when it wrote nothing since.
 */
export const makePieces = () => {
  let since = "";
  return {
    add: (text: string) => {
      since = endOf(since + text, COMPUTER_OUTPUT_PIECE);
    },
    take: (): string | null => {
      if (since === "") return null;
      const piece = since;
      since = "";
      return piece;
    },
  };
};
