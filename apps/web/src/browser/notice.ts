// SPDX-License-Identifier: AGPL-3.0-or-later
import { useCallback, useEffect, useRef, useState } from "react";

/** How long a line saying what did not work stays, as a toast on the phone. */
const NOTICE_FOR_MS = 4_000;

/** A line saying what did not work, which passes after a few seconds, and saying one. */
export function usePassingNotice(): readonly [string | null, (text: string) => void] {
  const [notice, setNotice] = useState<{ readonly text: string; readonly id: number } | null>(null);
  const said = useRef(0);
  useEffect(() => {
    if (notice === null) return;
    const timer = window.setTimeout(() => setNotice(null), NOTICE_FOR_MS);
    return () => window.clearTimeout(timer);
  }, [notice]);
  const say = useCallback((text: string) => {
    said.current += 1;
    setNotice({ text, id: said.current });
  }, []);
  return [notice?.text ?? null, say];
}
