// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics globalTimers:off -- a React hook, which runs on the platform's timers, outside any Effect program.
import type { Bot } from "@j3-bots/contracts";
import { useEffect, useState } from "react";
import { FIRST_MESSAGE_WAIT_MS } from "../presentation/opening.ts";

/**
 * Whether the operator's composer waits for `bot`'s first message, which the
 * bot is `writing` (`writingFirstMessage`), so that nothing they write crosses
 * its introduction. Never for long: `FIRST_MESSAGE_WAIT_MS` after this client
 * saw the bot start writing it, the composer takes messages again, and as
 * soon as the server reports the turn stalled. The time is this client's own,
 * so a clock set apart from the server's changes nothing.
 */
export function useFirstMessageWait(bot: Bot | null, writing: boolean): boolean {
  const state = bot?.state ?? null;
  const stalled = (state?._tag === "thinking" || state?._tag === "working") && state.stalled;
  const wait = bot !== null && writing && !stalled ? bot.id : null;
  const [over, setOver] = useState<string | null>(null);
  useEffect(() => {
    if (wait === null) return;
    const timer = setTimeout(() => setOver(wait), FIRST_MESSAGE_WAIT_MS);
    return () => clearTimeout(timer);
  }, [wait]);
  return wait !== null && over !== wait;
}
