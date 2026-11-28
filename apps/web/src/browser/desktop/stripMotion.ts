// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserTabRef } from "@j3-bots/contracts";
import { type SpringState, springs, springStep } from "@j3-bots/design-tokens";
import { drive, reducedMotion } from "../../components/avatar/ticker";
import type { Room } from "./tabLayout";

// The tab strip's motion, on the page's one frame loop (decision 0052): each
// tab travels to its place and width on the `slide` spring, so a burst of
// changes bends every tab from where it is drawn and at the speed it has. A
// new tab opens from nothing where it goes, a closed one closes to nothing
// where it was as the others close up, and the tab being dragged is drawn
// under the pointer. The front tab's background slides from the tab it left
// to the one it marks. Everything is on `transform`, `width` and `opacity`.
// Under reduced motion every value is at its target at once.

const SPRING = springs.slide;
/** Where a value counts as arrived: this close, in px or in opacity, and this slow. */
const REST = { distance: 0.25, speed: 0.5 } as const;
const OPACITY_REST = { distance: 0.01, speed: 0.05 } as const;

interface Channel {
  x: SpringState;
  w: SpringState;
  o: SpringState;
  to: { x: number; w: number; o: number };
  /** Being dragged: drawn where the pointer is, at once. */
  held: boolean;
  /** Closing: told once it reaches nothing. */
  leaving: boolean;
}

/** Where each tab goes this time. */
interface Arrangement {
  /** Every tab drawn, with the room it goes to. */
  readonly targets: ReadonlyMap<BrowserTabRef, Room>;
  /** The tabs closing: they shrink to nothing at their room's start. */
  readonly leaving: ReadonlySet<BrowserTabRef>;
  /** The tab new to the strip that opens from a room it already had, as one dragged in from the other window. */
  readonly seeded: ReadonlyMap<BrowserTabRef, Room>;
  /** The tab being dragged, and where its start is drawn. */
  readonly held: { readonly ref: BrowserTabRef; readonly x: number } | null;
  /** The tab whose background marks it as in front. */
  readonly front: BrowserTabRef | null;
}

const at = (x: number): SpringState => ({ x, v: 0 });

const stepValue = (
  state: SpringState,
  to: number,
  seconds: number,
  rest: { readonly distance: number; readonly speed: number },
): { readonly state: SpringState; readonly moving: boolean } => {
  if (!Number.isFinite(seconds)) return { state: at(to), moving: false };
  const next = springStep(state, to, SPRING.frequency, SPRING.damping, seconds);
  const arrived = Math.abs(next.x - to) < rest.distance && Math.abs(next.v) < rest.speed;
  return arrived ? { state: at(to), moving: false } : { state: next, moving: true };
};

export interface StripMotion {
  /** The element of a tab, as React mounts it, or `null` as it goes. */
  readonly tab: (ref: BrowserTabRef, element: HTMLElement | null) => void;
  /** What holds the tabs, sized to them; and the front tab's background. */
  readonly layer: (element: HTMLElement | null) => void;
  readonly highlight: (element: HTMLElement | null) => void;
  readonly arrange: (arrangement: Arrangement) => void;
  /** Where a tab is drawn now, if it is. */
  readonly drawnAt: (ref: BrowserTabRef) => Room | null;
  readonly stop: () => void;
}

/**
 * The motion of one strip. `gone` is told when a closing tab reaches
 * nothing, for the strip to stop drawing it.
 */
export function stripMotion(gone: (ref: BrowserTabRef) => void): StripMotion {
  const channels = new Map<BrowserTabRef, Channel>();
  const elements = new Map<BrowserTabRef, HTMLElement>();
  let layer: HTMLElement | null = null;
  let highlight: HTMLElement | null = null;
  let front: BrowserTabRef | null = null;
  /** The front's background: from where it was as the front changed, to the tab it marks now. */
  let blend: { from: Room; t: SpringState } | null = null;
  let first = true;
  let stopLoop: (() => void) | null = null;

  const rtl = () => layer !== null && getComputedStyle(layer).direction === "rtl";

  const drawnRoom = (ref: BrowserTabRef | null): Room | null => {
    const channel = ref === null ? undefined : channels.get(ref);
    return channel === undefined ? null : { x: channel.x.x, width: Math.max(0, channel.w.x) };
  };

  const highlightRoom = (): Room | null => {
    const target = drawnRoom(front);
    if (target === null || blend === null) return target;
    const t = blend.t.x;
    return {
      x: blend.from.x + (target.x - blend.from.x) * t,
      width: blend.from.width + (target.width - blend.from.width) * t,
    };
  };

  const write = () => {
    const flip = rtl() ? -1 : 1;
    let end = 0;
    for (const [ref, channel] of channels) {
      end = Math.max(end, channel.x.x + channel.w.x);
      const element = elements.get(ref);
      if (element === undefined) continue;
      element.style.transform = `translateX(${(flip * Math.round(channel.x.x * 100)) / 100}px)`;
      element.style.width = `${Math.max(0, Math.round(channel.w.x * 100) / 100)}px`;
      element.style.opacity = channel.o.x >= 0.999 ? "" : String(Math.max(0, channel.o.x));
    }
    if (layer !== null) layer.style.width = `${Math.ceil(end)}px`;
    if (highlight !== null) {
      const room = highlightRoom();
      highlight.style.visibility = room === null ? "hidden" : "";
      if (room !== null) {
        highlight.style.transform = `translateX(${(flip * Math.round(room.x * 100)) / 100}px)`;
        highlight.style.width = `${Math.round(room.width * 100) / 100}px`;
      }
    }
  };

  const step = (dt: number): boolean => {
    let moving = false;
    const arrived: Array<BrowserTabRef> = [];
    for (const [ref, channel] of channels) {
      if (!channel.held) {
        const x = stepValue(channel.x, channel.to.x, dt, REST);
        channel.x = x.state;
        moving ||= x.moving;
      }
      const w = stepValue(channel.w, channel.to.w, dt, REST);
      const o = stepValue(channel.o, channel.to.o, dt, OPACITY_REST);
      channel.w = w.state;
      channel.o = o.state;
      moving ||= w.moving || o.moving;
      if (channel.leaving && !w.moving && !o.moving && channel.w.x === 0) arrived.push(ref);
    }
    if (blend !== null) {
      const t = stepValue(blend.t, 1, dt, OPACITY_REST);
      blend.t = t.state;
      if (t.moving) moving = true;
      else blend = null;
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
    arrange: ({ targets, leaving, seeded, held, front: inFront }) => {
      // Nothing plays as the strip first shows: its tabs are just there.
      const still = first || reducedMotion();
      first = false;
      for (const [ref, room] of targets) {
        const closing = leaving.has(ref);
        const to = { x: room.x, w: closing ? 0 : room.width, o: closing ? 0 : 1 };
        const channel = channels.get(ref);
        if (channel === undefined) {
          const seed = seeded.get(ref);
          const from = still
            ? { x: at(to.x), w: at(to.w), o: at(to.o) }
            : seed !== undefined
              ? { x: at(seed.x), w: at(seed.width), o: at(1) }
              : { x: at(room.x), w: at(0), o: at(0) };
          channels.set(ref, { ...from, to, held: false, leaving: closing });
          continue;
        }
        channel.to = to;
        channel.leaving = closing;
        channel.held = held?.ref === ref;
        if (channel.held && held !== null) channel.x = at(held.x);
      }
      for (const ref of channels.keys()) {
        if (targets.has(ref)) continue;
        channels.delete(ref);
        const element = elements.get(ref);
        if (element !== undefined) {
          element.style.transform = "";
          element.style.width = "";
          element.style.opacity = "";
        }
      }
      if (inFront !== front) {
        const was = highlightRoom();
        front = inFront;
        blend =
          still || was === null || drawnRoom(inFront) === null ? null : { from: was, t: at(0) };
      }
      if (still) {
        for (const channel of channels.values()) {
          channel.x = at(channel.held ? channel.x.x : channel.to.x);
          channel.w = at(channel.to.w);
          channel.o = at(channel.to.o);
        }
        blend = null;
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
