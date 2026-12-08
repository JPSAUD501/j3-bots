// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserCursor } from "@j3-bots/client-runtime";
import {
  arrivingAt,
  pointerAside,
  pointerBounds,
  type PointerMotion,
  restingAt,
  startMove,
  stepPointer,
  tagOffset,
  tagSide,
  type TagSide,
} from "@j3-bots/client-runtime/presentation";
import type { Bot } from "@j3-bots/contracts";
import { eases, moveResponse, pointer, resolveAvatar } from "@j3-bots/design-tokens";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { drive, reducedMotion } from "../components/avatar/ticker";
import { useReducedMotion } from "../onboarding/motion";
import type { Size } from "./input";

/** What a pointer shows of its bot: its color, and its name on hover. */
export type PointerBot = Pick<Bot, "id"> & {
  readonly profile: Pick<Bot["profile"], "name" | "avatar">;
};

/** Where a bot points, in the page's px, and which of its points this is. */
export type PointerPoint = Pick<BrowserCursor, "x" | "y" | "action" | "sequence">;

/** Where the tag shows while a mouse rests on the arrow, and how large it is. */
interface Shown {
  readonly side: TagSide;
  readonly size: Size;
}

/**
 * A bot's own pointer over the page, as a system pointer is drawn: a
 * rounded arrow in the bot's color, edged in white. `point` is where it
 * points, in the px of a page of `page`'s size. A mouse resting on the arrow
 * shows a tag with the bot's name beside it, clear of the page's edges; a
 * touch shows none.
 *
 * It moves as `pointerMotion` in the client runtime says: it comes in from
 * behind its arrow where it first points, travels to each next point on the
 * path that suits the way it already heads, and leans into the move on its
 * tip, never more than `pointer.lean.most`; the tag and the ring never turn.
 * A click (`clicked`, the click's sequence, while it is still to answer)
 * plays as the pointer arrives, a small ring that spreads and fades in
 * `pointer.ring`; `onAnswered` says so, for the click to be answered once.
 * While the person holds the tab (`held`) it moves aside and fades. Under
 * reduced motion it is where it points at once, upright, and its ring only
 * fades. A pointer at rest draws nothing.
 */
export function BotCursor({
  bot,
  point,
  page,
  layer,
  clicked,
  onAnswered,
  held = false,
}: {
  readonly bot: PointerBot;
  readonly point: PointerPoint;
  readonly page: Size;
  /** Drawn over the pointers of lower layers: the bot that pointed last is on top. */
  readonly layer: number;
  readonly clicked: number | null;
  /** The click `clicked` was answered: the next time this pointer shows, it is not answered again. */
  readonly onAnswered?: (clicked: number) => void;
  readonly held?: boolean;
}) {
  const ink = `var(--bot-${resolveAvatar(bot.profile.avatar).color})`;
  const reduced = useReducedMotion();
  const placed = useRef<HTMLSpanElement>(null);
  const leaning = useRef<HTMLSpanElement>(null);
  const arrow = useRef<SVGSVGElement>(null);
  const ring = useRef<HTMLSpanElement>(null);
  const tag = useRef<HTMLSpanElement>(null);

  // The motion, stepped on the page's frame loop while anything of it moves.
  const motion = useRef<PointerMotion | null>(null);
  const drawn = useRef({ placed: "", lean: "" });
  /** Whether the motion is on the frame loop, and what takes it off. */
  const running = useRef(false);
  const stopRunning = useRef<() => void>(() => {});
  /** The click to play when the pointer arrives; a newer point drops it. */
  const pending = useRef<number | null>(null);

  const draw = useEffectEvent((now: PointerMotion, size: Size) => {
    const at =
      size.width > 0 && size.height > 0
        ? `translate(${(now.tipX / size.width) * 100}%, ${(now.tipY / size.height) * 100}%)`
        : "";
    // An upright arrow writes no turn at all.
    const lean = now.lean === 0 ? "" : `rotate(${now.lean.toFixed(3)}deg)`;
    if (at !== drawn.current.placed && placed.current !== null) {
      drawn.current.placed = at;
      placed.current.style.transform = at;
    }
    if (lean !== drawn.current.lean && leaning.current !== null) {
      drawn.current.lean = lean;
      leaning.current.style.transform = lean;
    }
  });

  // A click, as the pointer lands: a small ring spreads and fades, at full strength until `ringHold`.
  const playClick = useEffectEvent((click: number) => {
    onAnswered?.(click);
    const hold = pointer.ringHold / pointer.ring;
    ring.current?.animate(
      reduced
        ? [{ opacity: 1 }, { opacity: 1, offset: hold }, { opacity: 0 }]
        : [
            { transform: `scale(${pointer.ringFrom})`, opacity: 1, easing: eases.out },
            { opacity: 1, offset: hold },
            { transform: `scale(${pointer.ringTo})`, opacity: 0 },
          ],
      { duration: pointer.ring },
    );
  });

  const arrived = useEffectEvent(() => {
    const click = pending.current;
    pending.current = null;
    if (click !== null) playClick(click);
  });

  const frame = useEffectEvent((seconds: number): boolean => {
    const now = motion.current;
    if (now === null) return false;
    // The loop's own reading, not the one this last rendered with: the loop ends every step at
    // once the moment motion is reduced, before this renders again, and lets go of it after.
    const instant = reducedMotion();
    const step = stepPointer(now, seconds, { lean: !instant, reduced: instant });
    motion.current = step.motion;
    draw(step.motion, page);
    if (step.arrived) arrived();
    return !step.resting;
  });

  /** Puts the motion on the frame loop, unless it is there already. */
  const run = useEffectEvent(() => {
    if (running.current) return;
    running.current = true;
    // Under reduced motion the loop steps it once, there and then, to rest.
    stopRunning.current = drive((seconds) => {
      const more = frame(seconds);
      if (!more) running.current = false;
      return more;
    });
  });
  useEffect(
    () => () => {
      stopRunning.current();
      running.current = false;
    },
    [],
  );
  // A page of another size puts the same point elsewhere in the drawing: drawn again, at rest too.
  const { width, height } = page;
  useLayoutEffect(() => {
    if (motion.current !== null) draw(motion.current, { width, height });
  }, [width, height]);

  // Each point: from where it is on its path, mid-move too, or in from behind its arrow where it first points.
  const pointed = useEffectEvent((to: PointerPoint) => {
    const at = { x: to.x, y: to.y };
    const bounds = pointerBounds(page);
    const now = motion.current;
    if (now === null) {
      motion.current = reduced ? startMove(restingAt(at), at, 0, bounds) : arrivingAt(at, bounds);
      draw(motion.current, page);
    } else {
      const share =
        Math.hypot(at.x - now.x, at.y - now.y) / Math.max(1, Math.hypot(page.width, page.height));
      motion.current = startMove(now, at, moveResponse(share), bounds);
    }
    pending.current = to.action === "click" && clicked === to.sequence ? to.sequence : null;
    run();
  });
  useLayoutEffect(() => pointed(point), [point]);

  // The person takes the tab: it moves aside, and fades until it is given back, when it fades
  // back where it waited and goes on from there.
  const wasHeld = useRef(held);
  const holding = useEffectEvent((now: boolean) => {
    if (now === wasHeld.current) return;
    wasHeld.current = now;
    const motionNow = motion.current;
    if (!now || motionNow === null || page.width <= 0 || page.height <= 0) return;
    const target = motionNow.moving
      ? { x: motionNow.path.x1, y: motionNow.path.y1 }
      : { x: motionNow.x, y: motionNow.y };
    const aside = pointerAside({ x: target.x / page.width, y: target.y / page.height });
    pending.current = null;
    motion.current = startMove(
      motionNow,
      { x: target.x + aside.x, y: target.y + aside.y },
      pointer.asideResponse,
      pointerBounds(page),
    );
    run();
  });
  useEffect(() => holding(held), [held]);

  // The tag: shown while a mouse rests on the arrow, or on the tag it opened; placed as it opens.
  const [shown, setShown] = useState<Shown | null>(null);
  const isShown = useRef(false);
  const hover = useEffectEvent((event: PointerEvent | null) => {
    const reach = pointer.hoverReach;
    const under = (element: Element | null): boolean => {
      if (element === null || event === null) return false;
      const box = element.getBoundingClientRect();
      return (
        event.clientX >= box.left - reach &&
        event.clientX <= box.right + reach &&
        event.clientY >= box.top - reach &&
        event.clientY <= box.bottom + reach
      );
    };
    const over =
      event !== null &&
      event.pointerType === "mouse" &&
      (under(arrow.current) || (isShown.current && under(tag.current)));
    if (over === isShown.current) return;
    isShown.current = over;
    const at = placed.current;
    const area = at?.parentElement ?? null;
    const label = tag.current;
    if (!over || at === null || area === null || label === null) {
      setShown(null);
      return;
    }
    const box = area.getBoundingClientRect();
    const tip = at.getBoundingClientRect();
    const size = { width: label.offsetWidth, height: label.offsetHeight };
    setShown({
      side: tagSide({ x: tip.left - box.left, y: tip.top - box.top }, size, box),
      size,
    });
  });
  useEffect(() => {
    const moved = (event: PointerEvent) => hover(event);
    const gone = () => hover(null);
    // Captured, so a surface that keeps its pointer events to itself still tells it.
    window.addEventListener("pointermove", moved, { capture: true, passive: true });
    document.documentElement.addEventListener("pointerleave", gone);
    window.addEventListener("blur", gone);
    return () => {
      window.removeEventListener("pointermove", moved, { capture: true });
      document.documentElement.removeEventListener("pointerleave", gone);
      window.removeEventListener("blur", gone);
    };
  }, []);
  const offset = shown === null ? pointer.tagAt : tagOffset(shown.side, shown.size);

  return (
    <span
      ref={placed}
      aria-hidden
      className="fade-in pointer-events-none absolute inset-0 block"
      style={{
        zIndex: shown === null ? layer : layer + 1000,
        opacity: held ? pointer.heldOpacity : 1,
        transition: `opacity var(--duration-state) ${eases.out}`,
      }}
    >
      <span
        ref={ring}
        className="absolute block rounded-pill border-2 opacity-0"
        style={{
          left: -pointer.ringSize / 2,
          top: -pointer.ringSize / 2,
          width: pointer.ringSize,
          height: pointer.ringSize,
          borderColor: ink,
          boxShadow: pointer.ringEdge,
        }}
      />
      {/* The arrow turns on its tip, at the box's corner: the tip stays on the point. */}
      <span ref={leaning} className="absolute top-0 left-0 block origin-top-left">
        <svg
          ref={arrow}
          width={pointer.box}
          height={pointer.box}
          viewBox={`0 0 ${pointer.box} ${pointer.box}`}
          className="absolute block overflow-visible"
          style={{ left: -pointer.tip.x, top: -pointer.tip.y, filter: pointer.arrowShadow }}
        >
          <path
            d={pointer.arrow}
            fill={ink}
            stroke={pointer.light}
            strokeWidth={pointer.outline}
            strokeLinejoin="round"
          />
        </svg>
      </span>
      <span
        ref={tag}
        className="absolute top-0 left-0 block w-max rounded-sm px-2 py-0.5 text-xs font-semibold break-words"
        style={{
          maxWidth: pointer.tagWidest,
          transform: `translate(${offset.x}px, ${offset.y}px)`,
          background: pointer.light,
          color: pointer.ink,
          border: `${pointer.tagEdge}px solid ${ink}`,
          boxShadow: pointer.tagShadow,
          opacity: shown === null ? 0 : 1,
          transition: reduced ? "none" : `opacity var(--duration-state) ${eases.out}`,
        }}
      >
        <span className="line-clamp-2">{bot.profile.name}</span>
      </span>
    </span>
  );
}
