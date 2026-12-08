// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useState } from "react";

/** How long a still stays under a page's view once the view is back, while its first frame comes. */
export const STILL_LINGERS_MS = 250;

/**
 * True while `hidden` is, and for `ms` after it ends: a still picture of a
 * page stays under the page's view once the view is back, while its first
 * frame comes.
 */
export function useLingering(hidden: boolean, ms: number): boolean {
  const [was, setWas] = useState(hidden);
  const [lingering, setLingering] = useState(false);
  if (was !== hidden) {
    setWas(hidden);
    setLingering(!hidden);
  }
  useEffect(() => {
    if (!lingering) return;
    const timer = setTimeout(() => setLingering(false), ms);
    return () => clearTimeout(timer);
  }, [lingering, ms]);
  return hidden || lingering;
}
