// SPDX-License-Identifier: AGPL-3.0-or-later
import { type RefObject, useLayoutEffect, useRef } from "react";

/**
 * Gives the pane's heading the focus once the button that held it goes, as a
 * Stop does when the work it ends is over, and Bring back to the list once the
 * bot is there: as it starts to close, while it is not `offered` but still
 * drawn. Answers the ref for the button.
 */
export function useFocusAfterLeaving(
  heading: RefObject<HTMLHeadingElement | null> | undefined,
  offered: boolean,
) {
  const drawn = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    if (!offered && drawn.current !== null && drawn.current === document.activeElement) {
      heading?.current?.focus();
    }
  }, [offered, heading]);
  return (element: HTMLButtonElement | null) => {
    if (element === null) return;
    drawn.current = element;
    // React runs this before it takes the button out of the page, as another button takes
    // its place, while focus is still on it.
    return () => {
      drawn.current = null;
      if (element !== document.activeElement) return;
      queueMicrotask(() => {
        const active = document.activeElement;
        if (active === null || active === document.body) heading?.current?.focus();
      });
    };
  };
}
