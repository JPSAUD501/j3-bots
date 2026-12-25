// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserTabRef } from "@j3-bots/contracts";
import { type Ref, useCallback, useRef, useState } from "react";

/**
 * How soon after a bubble at the address's end lost the keys a press on its
 * icon is the same click: the one that closed it, which does not open it again.
 */
export const CLOSED_BY_PRESS_MS = 300;

/** An icon at the end of the address, and the bubble it opens. */
export interface IconBubble {
  /** The tab the bubble is open on, or `null`. */
  readonly openOn: BrowserTabRef | null;
  /** The icon, which the bubble hangs under. */
  readonly anchor: HTMLElement | null;
  readonly setAnchor: Ref<HTMLButtonElement>;
  /** Each new value has the bubble take the keys, as a click or a key on the icon asks. */
  readonly focus: number | null;
  /** The icon pressed, by the keyboard (`keys`) or the pointer: its bubble opens until the person clicks elsewhere, or closes. */
  readonly press: (keys: boolean) => void;
  /** Closed by the person: with `Esc`, or by what they chose in it. */
  readonly close: () => void;
  /** Closed as the keys it had went elsewhere, which a press on its icon does too. */
  readonly leave: () => void;
}

/** The bubble of an icon that shows on the tab `ref` while `offered`: it goes with its icon. */
export function useIconBubble(ref: BrowserTabRef | null, offered: boolean): IconBubble {
  const [openOn, setOpenOn] = useState<BrowserTabRef | null>(null);
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const [focus, setFocus] = useState<number | null>(null);
  const leftAt = useRef(Number.NEGATIVE_INFINITY);
  if (openOn !== null && (!offered || openOn !== ref)) setOpenOn(null);
  const close = useCallback(() => setOpenOn(null), []);
  const leave = useCallback(() => {
    leftAt.current = performance.now();
    setOpenOn(null);
  }, []);
  const press = (keys: boolean) => {
    if (ref === null) return;
    if (!keys && (openOn === ref || performance.now() - leftAt.current < CLOSED_BY_PRESS_MS)) {
      setOpenOn(null);
      return;
    }
    setOpenOn(ref);
    setFocus((was) => (was ?? 0) + 1);
  };
  return { openOn, anchor, setAnchor, focus, press, close, leave };
}
