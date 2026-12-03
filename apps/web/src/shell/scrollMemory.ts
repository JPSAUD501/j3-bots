// SPDX-License-Identifier: AGPL-3.0-or-later
import { RECENT_CONVERSATIONS } from "@j3-bots/client-runtime";
import { useEffect, useLayoutEffect, useRef } from "react";

/**
 * How far from its end each conversation left scrolled up was read, by its
 * key, for as many conversations as the runtime keeps in memory, the most
 * recently scrolled last. One left at its end has none: it opens there.
 */
const remembered = new Map<string, number>();

const remember = (key: string, scrollTop: number) => {
  remembered.delete(key);
  // A timeline is laid out newest first, so its end is a scroll of 0.
  if (Math.abs(scrollTop) < 1) return;
  remembered.set(key, scrollTop);
  for (const oldest of remembered.keys()) {
    if (remembered.size <= RECENT_CONVERSATIONS) break;
    remembered.delete(oldest);
  }
};

/**
 * Keeps where the operator was reading the conversation `key` in `timeline`,
 * and puts them back there when they come back to it: once per timeline,
 * before it paints, as soon as it shows what it holds (`shown`).
 */
export function useScrollMemory(
  timeline: HTMLElement | null,
  key: string | null,
  shown: boolean,
): void {
  const restored = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (timeline === null || key === null || !shown || restored.current === timeline) return;
    restored.current = timeline;
    const at = remembered.get(key);
    if (at !== undefined) timeline.scrollTo({ top: at, behavior: "instant" });
  }, [timeline, key, shown]);
  useEffect(() => {
    if (timeline === null || key === null) return;
    const onScroll = () => remember(key, timeline.scrollTop);
    timeline.addEventListener("scroll", onScroll, { passive: true });
    return () => timeline.removeEventListener("scroll", onScroll);
  }, [timeline, key]);
}
