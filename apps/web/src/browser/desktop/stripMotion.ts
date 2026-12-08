// SPDX-License-Identifier: AGPL-3.0-or-later
import { browserCurveAt, browserCurves, browserMotion } from "@j3-bots/design-tokens";
import { drive, reducedMotion } from "../../components/avatar/ticker";
import type { Room } from "./tabLayout";

// The tab strip's motion, as Chrome's (decision 0172), on the page's one frame
// loop: each tab goes to its place and width in 200 ms on `out`, and a new
// target sets off again from where the tab is drawn, as Chrome's bounds
// animator does. A new tab grows from nothing where it goes, a closed one
// shrinks to nothing where it was as the others close up, and the tab being
// dragged, or a group dragged by its chip, is drawn under the pointer, as is one dragged in
// from another window, which comes whole. The front tab's background is under
// that tab, wherever it is drawn: it never travels from one tab to another.
// A group's chip travels as a tab does, and the tabs of a collapsed group
// shrink to nothing behind it, kept to open again. Everything is on
// `transform` and `width`. Under reduced motion every value is at its
// target at once.

/** One value on its way: from where it set off to where it goes, and how long it has gone. */
interface Tween {
  from: number;
  to: number;
  /** Seconds since it set off; at or past the move's length it is at `to`. */
  gone: number;
}

const MOVE = browserMotion.move / 1000;

const at = (value: number): Tween => ({ from: value, to: value, gone: MOVE });

const valueOf = (tween: Tween): number =>
  tween.gone >= MOVE
    ? tween.to
    : tween.from + (tween.to - tween.from) * browserCurveAt(browserCurves.out, tween.gone / MOVE);

/** Sends `tween` to `to` from where it is now, unless it already goes there. */
const retarget = (tween: Tween, to: number): void => {
  if (tween.to === to) return;
  tween.from = valueOf(tween);
  tween.to = to;
  tween.gone = 0;
};

interface Channel {
  x: Tween;
  w: Tween;
  /** Being dragged: drawn where the pointer is, at once. */
  held: boolean;
  /** Closing: told once it reaches nothing. */
  leaving: boolean;
}

/** Where each tab goes this time. */
interface Arrangement {
  /** Every tab drawn, with the room it goes to. */
  readonly targets: ReadonlyMap<string, Room>;
  /** The tabs closing: they shrink to nothing at their room's start. */
  readonly leaving: ReadonlySet<string>;
  /** The tabs of a collapsed group: they shrink to nothing, and stay. */
  readonly folded: ReadonlySet<string>;
  /**
   * What is being dragged, and where each start is drawn: a tab, or a
   * group's chip, tabs and line.
   */
  readonly held: ReadonlyMap<string, number>;
  /** The tab whose background marks it as in front. */
  readonly front: string | null;
}

export interface StripMotion {
  /** The element of a tab, as React mounts it, or `null` as it goes. */
  readonly tab: (ref: string, element: HTMLElement | null) => void;
  /** What holds the tabs, sized to them; and the front tab's background. */
  readonly layer: (element: HTMLElement | null) => void;
  readonly highlight: (element: HTMLElement | null) => void;
  readonly arrange: (arrangement: Arrangement) => void;
  /** Where a tab is drawn now, if it is. */
  readonly drawnAt: (ref: string) => Room | null;
  readonly stop: () => void;
}

/**
 * The motion of one strip. `gone` is told when a closing tab reaches
 * nothing, for the strip to stop drawing it.
 */
export function stripMotion(gone: (ref: string) => void): StripMotion {
  const channels = new Map<string, Channel>();
  const elements = new Map<string, HTMLElement>();
  let layer: HTMLElement | null = null;
  let highlight: HTMLElement | null = null;
  let front: string | null = null;
  let first = true;
  let stopLoop: (() => void) | null = null;

  const rtl = () => layer !== null && getComputedStyle(layer).direction === "rtl";

  const drawnRoom = (ref: string | null): Room | null => {
    const channel = ref === null ? undefined : channels.get(ref);
    return channel === undefined
      ? null
      : { x: valueOf(channel.x), width: Math.max(0, valueOf(channel.w)) };
  };

  const px = (value: number) => Math.round(value * 100) / 100;

  const write = () => {
    const flip = rtl() ? -1 : 1;
    let end = 0;
    for (const [ref, channel] of channels) {
      const x = valueOf(channel.x);
      const width = Math.max(0, valueOf(channel.w));
      end = Math.max(end, x + width);
      const element = elements.get(ref);
      if (element === undefined) continue;
      element.style.transform = `translateX(${flip * px(x)}px)`;
      element.style.width = `${px(width)}px`;
    }
    if (layer !== null) layer.style.width = `${Math.ceil(end)}px`;
    if (highlight !== null) {
      const room = drawnRoom(front);
      highlight.style.visibility = room === null ? "hidden" : "";
      if (room !== null) {
        highlight.style.transform = `translateX(${flip * px(room.x)}px)`;
        highlight.style.width = `${px(room.width)}px`;
      }
    }
  };

  const step = (dt: number): boolean => {
    let moving = false;
    const arrived: Array<string> = [];
    for (const [ref, channel] of channels) {
      channel.x.gone += dt;
      channel.w.gone += dt;
      moving ||= channel.x.gone < MOVE || channel.w.gone < MOVE;
      if (channel.leaving && channel.w.gone >= MOVE && channel.w.to === 0) arrived.push(ref);
    }
    write();
    for (const ref of arrived) {
      channels.delete(ref);
      gone(ref);
    }
    if (!moving) stopLoop = null;
    return moving;
  };

  const start = () => {
    if (stopLoop !== null) return;
    if (reducedMotion()) {
      step(Number.POSITIVE_INFINITY);
      return;
    }
    stopLoop = drive(step);
  };

  return {
    tab: (ref, element) => {
      if (element === null) elements.delete(ref);
      else elements.set(ref, element);
    },
    layer: (element) => {
      layer = element;
    },
    highlight: (element) => {
      highlight = element;
    },
    drawnAt: drawnRoom,
    arrange: ({ targets, leaving, folded, held, front: inFront }) => {
      // Nothing plays as the strip first shows: its tabs are just there.
      const still = first || reducedMotion();
      first = false;
      front = inFront;
      for (const [ref, room] of targets) {
        const closing = leaving.has(ref);
        const width = closing || folded.has(ref) ? 0 : room.width;
        const channel = channels.get(ref);
        const heldAt = held.get(ref);
        if (channel === undefined) {
          channels.set(ref, {
            x: at(heldAt ?? room.x),
            // A tab new to the strip opens from nothing where it goes; one dragged in from another
            // window comes whole, under the pointer.
            w: still || heldAt !== undefined ? at(width) : { from: 0, to: width, gone: 0 },
            held: heldAt !== undefined,
            leaving: closing,
          });
          continue;
        }
        channel.leaving = closing;
        channel.held = heldAt !== undefined;
        if (heldAt !== undefined) channel.x = at(heldAt);
        else retarget(channel.x, room.x);
        retarget(channel.w, width);
      }
      for (const ref of channels.keys()) {
        if (targets.has(ref)) continue;
        channels.delete(ref);
        const element = elements.get(ref);
        if (element !== undefined) {
          element.style.transform = "";
          element.style.width = "";
        }
      }
      if (still) {
        for (const channel of channels.values()) {
          channel.x.gone = MOVE;
          channel.w.gone = MOVE;
        }
      }
      write();
      start();
    },
    stop: () => {
      stopLoop?.();
      stopLoop = null;
    },
  };
}
