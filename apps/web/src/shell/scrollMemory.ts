// SPDX-License-Identifier: AGPL-3.0-or-later
import { RECENT_CONVERSATIONS } from "@j3-bots/client-runtime";
import { useEffect, useLayoutEffect, useRef } from "react";

/**
 * Where each conversation left scrolled up was read, by its key, for as many
 * conversations as the runtime keeps in memory, the most recently scrolled
 * last: how far from its end, and the row its drawing began at then. One
 * left at its end has none: it opens there.
 */
const remembered = new Map<string, { readonly top: number; readonly from: string | null }>();

const remember = (key: string, top: number, from: string | null) => {
  remembered.delete(key);
  // A timeline is laid out newest first, so its end is a scroll of 0.
  if (Math.abs(top) < 1) return;
  remembered.set(key, { top, from });
  for (const oldest of remembered.keys()) {
    if (remembered.size <= RECENT_CONVERSATIONS) break;
    remembered.delete(oldest);
  }
};

/**
 * The row the drawing of the conversation `key` began at when the operator
 * left it scrolled up, to draw it from there again; null for one left at its
 * end, or not lately.
 */
export const rememberedFrom = (key: string): string | null => remembered.get(key)?.from ?? null;

/** Forgets where the conversation `key` was read, as what the operator sends brings them to its end. */
export const forgetPlace = (key: string): void => {
  remembered.delete(key);
};

/**
 * Keeps where the operator was reading the conversation `key` in `timeline`,
 * and puts them back there when they come back to it: once per timeline,
 * before it paints, as soon as it shows what it holds (`shown`). Until then
 * it may hold only messages not sent yet, which say nothing of where they
 * were. `edge` is the row its drawing begins at, kept with where it was read.
 */
export function useScrollMemory(
  timeline: HTMLElement | null,
  key: string | null,
  shown: boolean,
  edge: string | null,
): void {
  const drawnFrom = useRef(edge);
  useLayoutEffect(() => {
    drawnFrom.current = edge;
    if (key === null || !shown) return;
    // More drawn above where it was read, as reading up does, is kept too.
    const at = remembered.get(key);
    if (at !== undefined) remembered.set(key, { top: at.top, from: edge });
  }, [key, shown, edge]);
  const restored = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (timeline === null || key === null || !shown || restored.current === timeline) return;
    restored.current = timeline;
    const at = remembered.get(key);
    if (at !== undefined) timeline.scrollTo({ top: at.top, behavior: "instant" });
  }, [timeline, key, shown]);
  useEffect(() => {
    if (timeline === null || key === null || !shown) return;
    const onScroll = () => remember(key, timeline.scrollTop, drawnFrom.current);
    timeline.addEventListener("scroll", onScroll, { passive: true });
    return () => timeline.removeEventListener("scroll", onScroll);
  }, [timeline, key, shown]);
}
