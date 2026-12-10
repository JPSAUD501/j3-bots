// SPDX-License-Identifier: AGPL-3.0-or-later
import { springs } from "@j3-bots/design-tokens";
import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";
import { play } from "./motion";

/**
 * Plays the change of `root`'s height when what it shows changes on screen,
 * `stage`, so what follows it closes up on `slide` instead of jumping: a
 * turn's row as its turn ends and again when the little ones it handed off
 * are home, a card as it settles into its line. The height it starts from is
 * the one last laid out, which an observer keeps, since what is inside may
 * move it between renders. Nothing moves under reduced motion (`play`).
 */
export function useFoldedHeight(root: RefObject<HTMLDivElement | null>, stage: string) {
  const height = useRef<number | null>(null);
  const shown = useRef(stage);
  useEffect(() => {
    const element = root.current;
    if (element === null || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      height.current = element.offsetHeight;
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [root]);
  useLayoutEffect(() => {
    const element = root.current;
    const from = height.current;
    if (element === null || stage === shown.current) return;
    shown.current = stage;
    const to = element.offsetHeight;
    if (from === null || Math.abs(from - to) < 2) return;
    play(
      element,
      [
        { height: `${from}px`, overflow: "clip" },
        { height: `${to}px`, overflow: "clip" },
      ],
      springs.slide,
    );
  }, [root, stage]);
}
