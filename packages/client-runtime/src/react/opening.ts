// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics globalTimers:off -- a React hook, which runs on the platform's timers, outside any Effect program.
// @effect-diagnostics globalDate:off -- the wait is timed on this client's own clock, from when it first saw the turn.
import type { Bot } from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";
import { useEffect, useSyncExternalStore } from "react";
import { FIRST_MESSAGE_WAIT_MS } from "../presentation/opening.ts";

/**
 * When this client first saw each opening turn being written, on its own
 * clock, by bot and turn start, or that it waits for it no more. Kept for as
 * long as the app runs, so that leaving the conversation, or a window that
 * shows it opening again, does not start the wait over.
 */
const waits = new Map<string, number | "over">();
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** The composer waits for the turn `key` no more. */
const endWait = (key: string) => {
  if (waits.get(key) === "over") return;
  waits.set(key, "over");
  for (const listener of listeners) listener();
};

/**
 * Whether the operator's composer waits for `bot`'s first message, which the
 * bot is `writing` (`writingFirstMessage`), so that nothing they write crosses
 * its introduction. Never for long: once the server reports the turn stalled,
 * or `FIRST_MESSAGE_WAIT_MS` after this client first saw the turn, the
 * composer takes messages again, and for that turn it does not wait again. A
 * retried opening is a new turn, which it waits for anew. The time is this
 * client's own, so a clock set apart from the server's changes nothing.
 */
export function useFirstMessageWait(bot: Bot | null, writing: boolean): boolean {
  const state = bot?.state ?? null;
  const turn =
    bot !== null && writing && (state?._tag === "thinking" || state?._tag === "working")
      ? { key: `${bot.id} ${DateTime.formatIso(state.since)}`, stalled: state.stalled }
      : null;
  const key = turn?.key ?? null;
  const stalled = turn?.stalled ?? false;
  const ended = useSyncExternalStore(subscribe, () => key !== null && waits.get(key) === "over");
  useEffect(() => {
    if (key === null) return;
    if (stalled) {
      endWait(key);
      return;
    }
    const seen = waits.get(key);
    if (seen === "over") return;
    const since = seen ?? Date.now();
    waits.set(key, since);
    const timer = setTimeout(
      () => endWait(key),
      Math.max(0, since + FIRST_MESSAGE_WAIT_MS - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [key, stalled]);
  return key !== null && !stalled && !ended;
}
