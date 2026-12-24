// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ScreenSpot } from "@j3-bots/desktop-bridge/screen";
import {
  type FocusEvent,
  type MouseEvent,
  type PointerEvent,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";

/** How long the bar's buttons stay once the pointer has left, in ms. */
const LINGERS = 450;
/** How far a press moves before it drags the bar, in px. */
const DRAGS_FROM = 4;
/** Where a press that moves is the text's own. */
const SELECTS = "input, .select-text";

/** What the app saw of the pointer, which the page may not be told by the system. */
export interface Pointed {
  readonly over: boolean;
}

/**
 * Whether the bar's buttons are out: while the pointer is on it, a moment
 * more, and while the keys are on one of them. `always` where the system
 * drags the window, and tells the page of no pointer over it.
 */
export const useOut = (always: boolean, pointed: Pointed | null) => {
  const [near, setNear] = useState(false);
  const [keys, setKeys] = useState(false);
  const timer = useRef<number>(undefined);
  const comes = () => {
    window.clearTimeout(timer.current);
    setNear(true);
  };
  const goes = () => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setNear(false), LINGERS);
  };
  const seenLeaving = useEffectEvent(goes);
  useEffect(() => {
    if (pointed?.over === false) seenLeaving();
  }, [pointed]);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return {
    out: always || near || pointed?.over === true || keys,
    on: {
      onPointerEnter: comes,
      // The page may not have been told that it left: then it does not enter again.
      onPointerMove: comes,
      onPointerLeave: goes,
      // A press leaves the keys on a button too: only those who go by them see it.
      onFocus: (event: FocusEvent) => setKeys(event.target.matches("button:focus-visible")),
      onBlur: () => setKeys(false),
    },
  };
};

/**
 * Drags the bar by any part of it, its buttons too: a press that moved is no
 * press on them. Only that a drag begins and ends is told: the app moves the
 * window with the pointer.
 */
export const useDrag = (onDrag: (held: ScreenSpot | null) => void) => {
  const press = useRef<(ScreenSpot & { readonly held: ScreenSpot; drags: boolean }) | null>(null);
  const end = () => {
    const drags = press.current?.drags === true;
    press.current = null;
    if (drags) onDrag(null);
  };
  const ended = useEffectEvent(end);
  useEffect(() => {
    // Let go of anywhere: a press on a button that left the bar in one move was never the bar's.
    const release = () => ended();
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
    return () => {
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
      // The bar gives its place to a question beside something while they drag it.
      release();
    };
  }, []);
  return {
    // The keys stay in the field: a press on the bar around it is only to drag it.
    onMouseDown: (event: MouseEvent) => {
      const { target } = event;
      if (target instanceof Element && target.closest(`button, ${SELECTS}`) === null) {
        event.preventDefault();
      }
    },
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      const { target } = event;
      if (event.button !== 0 || !(target instanceof Element) || target.closest(SELECTS)) return;
      press.current = {
        x: event.screenX,
        y: event.screenY,
        held: { x: event.clientX, y: event.clientY },
        drags: false,
      };
      // A button keeps its press until it moves.
      if (target.closest("button") === null) event.currentTarget.setPointerCapture(event.pointerId);
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const from = press.current;
      if (from === null) return;
      if ((event.buttons & 1) === 0) {
        end();
        return;
      }
      if (from.drags) return;
      if (Math.hypot(event.screenX - from.x, event.screenY - from.y) < DRAGS_FROM) return;
      from.drags = true;
      event.currentTarget.setPointerCapture(event.pointerId);
      onDrag(from.held);
    },
    onLostPointerCapture: end,
  };
};
