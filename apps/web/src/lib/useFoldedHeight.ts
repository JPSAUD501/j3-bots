// SPDX-License-Identifier: AGPL-3.0-or-later
import { springs } from "@j3-bots/design-tokens";
import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";
import { play } from "./motion";

/**
 * Plays the change of `root`'s height when what it shows changes on screen,
 * `stage`, so what follows it closes up on `slide` instead of jumping: a
 * turn's row as its turn ends and again when the little ones it handed off
 * are home, a card as it settles into its line, the composer's field as a
 * suggested reply comes and goes. The height it starts from is the one last
 * laid out, which an observer keeps, since what is inside may move it between
 * renders; a change on the way to another goes on from there. Where `root`
 * can show another thing altogether, `of` names the one it shows, whose
 * height is simply its own. Nothing moves under reduced motion (`play`).
 */
export function useFoldedHeight(root: RefObject<HTMLDivElement | null>, stage: string, of = "") {
  const height = useRef<number | null>(null);
  const shown = useRef({ stage, of });
  const moving = useRef<Animation | null>(null);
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
    const before = shown.current;
    if (element === null || (stage === before.stage && of === before.of)) return;
    shown.current = { stage, of };
    // Its own height, not the one a move still under way holds it at.
    moving.current?.cancel();
    moving.current = null;
    if (of !== before.of) return;
    const to = element.offsetHeight;
    if (from === null || Math.abs(from - to) < 2) return;
    moving.current = play(
      element,
      [
        { height: `${from}px`, overflow: "clip" },
        { height: `${to}px`, overflow: "clip" },
      ],
      springs.slide,
    );
  }, [root, stage, of]);
}
