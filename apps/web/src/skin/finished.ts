// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BotId } from "@j3-bots/contracts";
import { useEffect, useState } from "react";

/** How long the bot smiles once it is done, in ms. */
const SMILES = 1700;

/** What a bot is at, as far as finishing it goes. */
interface Doing {
  readonly botId: BotId;
  readonly busy: boolean;
  /** What tells the last thing it did well from the one before; null for none, as when that was stopped or failed. */
  readonly did: number | string | null;
}

/**
 * Whether the bot has just done what it was at, for as long as it is glad of
 * it: no longer busy, it has done something well since it began.
 */
export const useFinished = ({ botId, busy, did }: Doing): boolean => {
  const [was, setWas] = useState({ botId, busy, did, finished: false });
  if (was.botId !== botId || was.busy !== busy || was.did !== did) {
    const finished = was.botId === botId && was.busy && !busy && did !== null && did !== was.did;
    setWas({ botId, busy, did, finished });
  }
  const { finished } = was;
  useEffect(() => {
    if (!finished) return;
    const timer = window.setTimeout(() => setWas((then) => ({ ...then, finished: false })), SMILES);
    return () => window.clearTimeout(timer);
  }, [finished]);
  return finished;
};
