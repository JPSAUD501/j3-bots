// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserCursor } from "@j3-bots/client-runtime";
import {
  aimFrame,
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
import type { PointerVerbs } from "@j3-bots/client-runtime/wording";
import type { Bot, BrowserPointerAim } from "@j3-bots/contracts";
import {
  eases,
  motion as durations,
  moveResponse,
  pointer,
  resolveAvatar,
  springs,
} from "@j3-bots/design-tokens";
import {
  type CSSProperties,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { drive, reducedMotion } from "../components/avatar/ticker";
import { play } from "../lib/motion";
import { useReducedMotion } from "../onboarding/motion";
import type { Size } from "./input";

/** What a pointer shows of its bot: its color, and its name on hover. */
export type PointerBot = Pick<Bot, "id"> & {
  readonly profile: Pick<Bot["profile"], "name" | "avatar">;
};

/** Where a bot points, in the page's px, which of its points this is, and what it is to do there. */
export type PointerPoint = Pick<BrowserCursor, "x" | "y" | "action" | "sequence" | "aim">;

/** Where the tag shows, and how large it is. */
interface Shown {
  readonly side: TagSide;
  readonly size: Size;
}

/**
 * What the pointer is about to do on an element, from the point that said so
 * until a beat after it arrives (`pointer.gestureHold`), when it fades
 * (`leaving`). `sequence` is that point's.
 */
interface Gesture {
  readonly aim: BrowserPointerAim;
  readonly sequence: number;
  readonly leaving: boolean;
}

/** The gesture a point starts, or, at a point with no element, the one under way, leaving. */
function nextGesture(now: Gesture | null, to: PointerPoint): Gesture | null {
  if (to.aim !== null) return { aim: to.aim, sequence: to.sequence, leaving: false };
  return now === null || now.leaving ? now : { ...now, leaving: true };
}

/** Each corner of the marks: where it sits, and the two sides of it that are drawn. */
const CORNERS: Readonly<
  Record<"topLeft" | "topRight" | "bottomLeft" | "bottomRight", CSSProperties>
> = {
  topLeft: {
    left: 0,
    top: 0,
    borderRightWidth: 0,
    borderBottomWidth: 0,
    borderTopLeftRadius: pointer.markRadius,
  },
  topRight: {
    right: 0,
    top: 0,
    borderLeftWidth: 0,
    borderBottomWidth: 0,
    borderTopRightRadius: pointer.markRadius,
  },
  bottomLeft: {
    left: 0,
    bottom: 0,
    borderRightWidth: 0,
    borderTopWidth: 0,
    borderBottomLeftRadius: pointer.markRadius,
  },
  bottomRight: {
    right: 0,
    bottom: 0,
    borderLeftWidth: 0,
    borderTopWidth: 0,
    borderBottomRightRadius: pointer.markRadius,
  },
};

/** A share of the page, `pad` px further out. */
const out = (share: number, pad: number) => `calc(${share * 100}% - ${pad}px)`;
const wider = (share: number, pad: number) => `calc(${share * 100}% + ${pad * 2}px)`;

/**
 * A bot's own pointer over the page, as a system pointer is drawn: a
 * rounded arrow in the bot's color, edged in white. `point` is where it
 * points, in the px of a page of `page`'s size. A mouse resting on the arrow
 * shows a tag with the bot's name beside it, clear of the page's edges; a
 * touch shows none.
 *
 * Where it goes to an element to act on it (`point.aim`), the element gets
 * a mark at each corner in the bot's color, and the tag says what the
 * pointer is to do there, a verb in `verbs` and the element's name
 * ("Check · Direct flights only"), in two lines at most; a mouse resting on
 * it adds why, as the bot said it, or else whose pointer it is. Both show
 * from that point until a beat after the pointer arrives
 * (`pointer.gestureHold`), and then fade; a point with no aim, or the person
 * taking the tab, ends them sooner. Nothing else of the page is drawn on.
 *
 * It moves as `pointerMotion` in the client runtime says: it comes in from
 * behind its arrow where it first points, travels to each next point on the
 * path that suits the way it already heads, and leans into the move on its
 * tip, never more than `pointer.lean.most`; the tag and the ring never turn.
 * A click (`clicked`, the click's sequence, while it is still to answer)
 * plays as the pointer arrives, a small ring that spreads and fades in
 * `pointer.ring`; `onAnswered` says so, for the click to be answered once.
 * While the person holds the tab (`held`) it moves aside and fades. Under
 * reduced motion it is where it points at once, upright, its ring only
 * fades, and its marks only fade. A pointer at rest draws nothing.
 */
export function BotCursor({
  bot,
  point,
  page,
  layer,
  clicked,
  onAnswered,
  held = false,
  verbs,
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
  /** The verbs its label says, in the person's language: none, and it shows no label. */
  readonly verbs: PointerVerbs | null;
}) {
  const ink = `var(--bot-${resolveAvatar(bot.profile.avatar).color})`;
  const reduced = useReducedMotion();
  const placed = useRef<HTMLSpanElement>(null);
  const leaning = useRef<HTMLSpanElement>(null);
  const arrow = useRef<SVGSVGElement>(null);
  const ring = useRef<HTMLSpanElement>(null);
  const tag = useRef<HTMLSpanElement>(null);
  const marks = useRef<HTMLSpanElement>(null);

  // The motion, stepped on the page's frame loop while anything of it moves.
  const motion = useRef<PointerMotion | null>(null);
  const drawn = useRef({ placed: "", lean: "" });
  /** Whether the motion is on the frame loop, and what takes it off. */
  const running = useRef(false);
  const stopRunning = useRef<() => void>(() => {});
  /** The click to play when the pointer arrives; a newer point drops it. */
  const pending = useRef<number | null>(null);

  // What the pointer is about to do, and what ends it: its hold once it arrives, its fade.
  const [gesture, setGesture] = useState<Gesture | null>(() => nextGesture(null, point));
  const [gestureOf, setGestureOf] = useState(point);
  if (gestureOf !== point) {
    setGestureOf(point);
    setGesture(nextGesture(gesture, point));
  }
  /** The point of the gesture under way, which no hold or fade has ended yet: arriving reads it before a render. */
  const aiming = useRef<number | null>(null);
  const gestureTimer = useRef<number | null>(null);
  const stopGestureTimer = () => {
    if (gestureTimer.current !== null) window.clearTimeout(gestureTimer.current);
    gestureTimer.current = null;
  };
  const endGesture = useEffectEvent(() => {
    if (aiming.current === null) return;
    aiming.current = null;
    stopGestureTimer();
    setGesture((now) => (now === null || now.leaving ? now : { ...now, leaving: true }));
    gestureTimer.current = window.setTimeout(() => {
      gestureTimer.current = null;
      setGesture((now) => (now?.leaving === true ? null : now));
    }, durations.state);
  });
  useEffect(
    () => () => {
      if (gestureTimer.current !== null) window.clearTimeout(gestureTimer.current);
    },
    [],
  );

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
    // The marks and the label stay through the action, and a beat after.
    if (aiming.current !== null && gestureTimer.current === null) {
      gestureTimer.current = window.setTimeout(() => {
        gestureTimer.current = null;
        endGesture();
      }, pointer.gestureHold);
    }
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
    if (to.aim === null) {
      endGesture();
    } else {
      stopGestureTimer();
      aiming.current = to.sequence;
    }
    run();
  });
  useLayoutEffect(() => pointed(point), [point]);

  // The person takes the tab: it moves aside, and fades until it is given back, when it fades
  // back where it waited and goes on from there. What it was about to do ends.
  const wasHeld = useRef(held);
  const holding = useEffectEvent((now: boolean) => {
    if (now === wasHeld.current) return;
    wasHeld.current = now;
    const motionNow = motion.current;
    if (now) endGesture();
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

  // Marks for a new aim come in, from a little larger, as the pointer sets off.
  const marking = gesture?.sequence ?? null;
  useLayoutEffect(() => {
    if (marking === null || marks.current === null) return;
    play(
      marks.current,
      [
        { opacity: 0, transform: `scale(${pointer.markFrom})` },
        { opacity: 1, transform: "none" },
      ],
      springs.slide,
    );
  }, [marking]);

  // The label: what the pointer is to do, by an element's name.
  const name = gesture?.aim.name;
  const label =
    gesture === null || name === undefined || verbs === null
      ? null
      : { verb: verbs[gesture.aim.verb], name, reason: gesture.aim.reason ?? null };
  const labeled = label !== null && gesture !== null && !gesture.leaving;

  // The tag: the label while the pointer acts, and, while a mouse rests on the arrow or on the
  // tag, the bot's name, or with the label, why.
  const [hovered, setHovered] = useState(false);
  const tagShown = labeled || hovered;
  const tagOpen = useRef(tagShown);
  useLayoutEffect(() => {
    tagOpen.current = tagShown;
  }, [tagShown]);
  const isHovered = useRef(false);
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
      (under(arrow.current) || (tagOpen.current && under(tag.current)));
    if (over === isHovered.current) return;
    isHovered.current = over;
    setHovered(over);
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

  // Placed while it shows, for where the pointer is going and at the size of what it says now:
  // clear of the page's edges there. Kept as it fades, so it never jumps.
  const [shown, setShown] = useState<Shown | null>(null);
  const place = useEffectEvent(() => {
    const at = placed.current;
    const area = at?.parentElement ?? null;
    const now = motion.current;
    const words = tag.current;
    if (area === null || now === null || words === null || page.width <= 0 || page.height <= 0) {
      return;
    }
    const box = area.getBoundingClientRect();
    const to = now.moving ? { x: now.path.x1, y: now.path.y1 } : { x: now.x, y: now.y };
    const size = { width: words.offsetWidth, height: words.offsetHeight };
    const side = tagSide(
      { x: (to.x / page.width) * box.width, y: (to.y / page.height) * box.height },
      size,
      box,
    );
    setShown((was) =>
      was !== null &&
      was.side.x === side.x &&
      was.side.y === side.y &&
      was.size.width === size.width &&
      was.size.height === size.height
        ? was
        : { side, size },
    );
  });
  // After every render: what it says can change its size, and a place that did not change sets nothing.
  useLayoutEffect(() => {
    if (tagShown) place();
  });
  const offset = shown === null ? pointer.tagAt : tagOffset(shown.side, shown.size);

  const framed = gesture === null ? null : aimFrame(gesture.aim.box, page);
  const pad = pointer.markPad;

  return (
    <>
      {framed !== null && gesture !== null && (
        <span
          ref={marks}
          key={gesture.sequence}
          aria-hidden
          className="pointer-events-none absolute block"
          style={{
            left: out(framed.left, pad),
            top: out(framed.top, pad),
            width: wider(framed.width, pad),
            height: wider(framed.height, pad),
            zIndex: layer,
            filter: pointer.markShadow,
            opacity: gesture.leaving || held ? 0 : 1,
            transition: `opacity ${durations.state}ms ${eases.out}`,
          }}
        >
          {Object.entries(CORNERS).map(([key, corner]) => (
            <span
              key={key}
              className="absolute block"
              style={{
                width: pointer.mark,
                height: pointer.mark,
                borderStyle: "solid",
                borderColor: ink,
                borderWidth: pointer.markWidth,
                ...corner,
              }}
            />
          ))}
        </span>
      )}
      <span
        ref={placed}
        aria-hidden
        className="fade-in pointer-events-none absolute inset-0 block"
        style={{
          zIndex: tagShown ? layer + 1000 : layer,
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
            opacity: tagShown ? 1 : 0,
            transition: reduced ? "none" : `opacity var(--duration-state) ${eases.out}`,
          }}
        >
          {label === null ? (
            <span className="line-clamp-2">{bot.profile.name}</span>
          ) : (
            <>
              <span className="line-clamp-2" style={{ WebkitLineClamp: pointer.labelLines }}>
                {label.verb}
                <span className="font-normal" style={{ color: pointer.inkSoft }}>
                  {" · "}
                  {label.name}
                </span>
              </span>
              {hovered && (
                <span
                  className="line-clamp-3 font-normal"
                  style={{ color: pointer.inkSoft, WebkitLineClamp: pointer.reasonLines }}
                >
                  {label.reason ?? bot.profile.name}
                </span>
              )}
            </>
          )}
        </span>
      </span>
    </>
  );
}
