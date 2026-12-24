// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useState } from "react";

/** How long the bot smiles once it is done, in ms. */
const SMILES = 1700;

/**
 * Whether the bot has just done what it was at, for as long as it is glad of
 * it: what it is at went from `busy` straight to `free`.
 */
export const useFinished = (now: string, busy: string, free: string): boolean => {
  const [was, setWas] = useState({ now, finished: false });
  if (was.now !== now) setWas({ now, finished: was.now === busy && now === free });
  const { finished } = was;
  useEffect(() => {
    if (!finished) return;
    const timer = window.setTimeout(() => setWas((then) => ({ ...then, finished: false })), SMILES);
    return () => window.clearTimeout(timer);
  }, [finished]);
  return finished;
};
