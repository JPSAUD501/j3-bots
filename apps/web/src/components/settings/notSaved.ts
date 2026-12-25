// SPDX-License-Identifier: AGPL-3.0-or-later
import { createContext, useEffect, useRef } from "react";

/**
 * What a row of Settings calls as a change of its own was not saved, besides
 * saying so itself: once its page is gone, the app says it instead.
 */
export const NotSaved = createContext<() => void>(() => undefined);

/** `say`, once the page that calls this is gone; while it shows, its rows say what failed. */
export function useOnceGone(say: () => void): () => void {
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);
  return () => {
    if (!shown.current) say();
  };
}
