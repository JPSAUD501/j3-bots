// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  leanFor,
  pathAt,
  pointerBounds,
  pointerPath,
  tagOffset,
  tagSide,
} from "@j3-bots/client-runtime/presentation";
import { type BotColor, eases, motion as durations, pointer } from "@j3-bots/design-tokens";
import type {
  ScreenCursor as ScreenCursorState,
  ScreenPart,
  ScreenSpot,
} from "@j3-bots/desktop-bridge/screen";
import {
  ARRIVES_MS,
  glideBetween,
  GRIP_MS,
  travelBetween,
} from "@j3-bots/desktop-bridge/screenTravel";
import { useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import {
  POINTER_TAG,
  PointerArrow,
  PointerRing,
  pointerTagLook,
  spreadRing,
} from "../browser/pointerParts";
import { reducedMotion } from "../lib/motion";

interface Size {
  readonly width: number;
  readonly height: number;
}

/** How many places of its way the arrow is drawn through, with the ones between them in a line. */
const STEPS = 24;
/** The arrow comes from under the bar this small, and is in full by this share of its way. */
const COMES_FROM = 0.6;
const IN_FULL = 0.35;
/** It sets off like a hand does, at once and fast, and has most of its time to land softly. */
const GLIDE = { easing: "cubic-bezier(0.3, 0.02, 0.12, 1)", topSpeed: 2.4 } as const;

const at = ({ x, y }: ScreenSpot) => `translate(${x}px, ${y}px)`;

/** Where the arrow comes from the first time: under the bar. */
const doorOf = (bar: ScreenPart | null, to: ScreenSpot): ScreenSpot =>
  bar === null ? to : { x: (bar.from.x + bar.to.x) / 2, y: bar.to.y };

const steps = <Frame,>(each: (share: number) => Frame): Array<Frame> =>
  Array.from({ length: STEPS + 1 }, (_, step) => each(step / STEPS));

/** A drag, in the line and the time the hands do it in, once they hold the button. */
const dragOf = (from: ScreenSpot, to: ScreenSpot) => {
  const way = travelBetween(from, to);
  return {
    timing: { duration: way.ms, delay: GRIP_MS },
    moves: steps((share) => ({ transform: at(way.at(share)) })),
    leans: null,
  };
};

/**
 * How the arrow goes where the bot is to act: along the path a hand would
 * take, which bows a little, leaning into it. With `plain` motion it goes in a
 * line and upright: where it goes is what it says, so it still goes there.
 */
const glideOf = (
  { from, to }: ScreenCursorState,
  { bar, screen, plain }: { bar: ScreenPart | null; screen: Size; plain: boolean },
) => {
  const start = from ?? doorOf(bar, to);
  const duration = from === null ? ARRIVES_MS : glideBetween(from, to);
  const path = pointerPath(start, to, { x: 0, y: 0 }, false, pointerBounds(screen));
  const placeAt = (share: number): ScreenSpot =>
    plain
      ? { x: start.x + (to.x - start.x) * share, y: start.y + (to.y - start.y) * share }
      : pathAt(path, share);
  const fastest = (1_000 * GLIDE.topSpeed) / Math.max(duration, 1);
  const lean = plain ? 0 : leanFor((to.x - start.x) * fastest, (to.y - start.y) * fastest);
  return {
    timing: { duration, easing: GLIDE.easing },
    moves: steps((share) => {
      if (from !== null) return { transform: at(placeAt(share)) };
      const shown = Math.min(1, share / IN_FULL);
      const scale = plain ? 1 : COMES_FROM + (1 - COMES_FROM) * shown;
      return { transform: `${at(placeAt(share))} scale(${scale})`, opacity: shown };
    }),
    leans: lean === 0 ? null : steps((share) => `rotate(${lean * Math.sin(Math.PI * share)}deg)`),
  };
};

/**
 * The bot's own pointer over the person's screen (decision 0194), which its
 * hands follow: an arrow in its color that comes from under the bar, goes to
 * where the bot acts as a hand would, and rests there. A click plays a small ring
 * where it was, which stays there if the arrow goes on at once, and a drag
 * holds one. The name of what it goes to click stands beside it until a moment
 * after it got there, or until the next picture where that would show it.
 * While the person uses the computer it waits, faded.
 */
export function ScreenCursor({
  cursor,
  bar,
  screen,
  color,
}: {
  /** Null once the bot is done with it, and it fades. */
  readonly cursor: ScreenCursorState | null;
  readonly bar: ScreenPart | null;
  readonly screen: Size;
  readonly color: BotColor;
}) {
  const [shown, setShown] = useState(cursor);
  if (cursor !== null && cursor !== shown) setShown(cursor);
  if (shown === null) return null;
  const ink = `var(--bot-${color})`;
  const { move, clicked } = shown;
  const strength = cursor === null ? 0 : cursor.away ? pointer.heldOpacity : 1;
  return (
    <span
      aria-hidden
      className="absolute inset-0 block"
      style={{ opacity: strength, transition: `opacity ${durations.state}ms ${eases.out}` }}
    >
      {clicked !== null && <Click key={`click ${clicked.nth}`} at={clicked.at} ink={ink} />}
      <Arrow
        // Each time it sets off.
        key={`arrow ${move}`}
        cursor={shown}
        bar={bar}
        screen={screen}
        ink={ink}
      />
    </span>
  );
}

/** The ring of one click, played once. */
function Click({ at: place, ink }: { readonly at: ScreenSpot; readonly ink: string }) {
  const ring = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (ring.current !== null) spreadRing(ring.current, reducedMotion());
  }, []);
  return (
    <span className="absolute top-0 left-0 block" style={{ transform: at(place) }}>
      <PointerRing ref={ring} ink={ink} />
    </span>
  );
}

function Arrow({
  cursor,
  bar,
  screen,
  ink,
}: {
  readonly cursor: ScreenCursorState;
  readonly bar: ScreenPart | null;
  readonly screen: Size;
  readonly ink: string;
}) {
  const { to, label, drags } = cursor;
  const arrow = useRef<HTMLSpanElement>(null);
  const leaning = useRef<HTMLSpanElement>(null);
  const setOff = useEffectEvent(() => {
    const { from } = cursor;
    const { timing, moves, leans } =
      drags && from !== null
        ? dragOf(from, to)
        : glideOf(cursor, { bar, screen, plain: reducedMotion() });
    if (timing.duration === 0) return;
    arrow.current?.animate(moves, { ...timing, fill: "backwards" });
    if (leans !== null) leaning.current?.animate({ transform: leans }, timing);
  });
  useLayoutEffect(() => setOff(), []);
  return (
    <span
      ref={arrow}
      className="absolute top-0 left-0 block origin-top-left"
      style={{ transform: at(to) }}
    >
      {drags && <PointerRing ink={ink} holds />}
      <span ref={leaning} className="absolute top-0 left-0 block origin-top-left">
        <PointerArrow ink={ink} />
      </span>
      {label !== null && (
        <Tag to={to} screen={screen} ink={ink}>
          {label}
        </Tag>
      )}
    </span>
  );
}

/** The name beside the arrow, clear of the screen's edges where it is going. */
function Tag({
  to,
  screen,
  ink,
  children,
}: {
  readonly to: ScreenSpot;
  readonly screen: Size;
  readonly ink: string;
  readonly children: string;
}) {
  const tag = useRef<HTMLSpanElement>(null);
  const place = useEffectEvent(() => {
    if (tag.current === null) return;
    const { offsetWidth: width, offsetHeight: height } = tag.current;
    const { x, y } = tagOffset(tagSide(to, { width, height }, screen), { width, height });
    tag.current.style.transform = `translate(${x}px, ${y}px)`;
    const shows = ARRIVES_MS + pointer.gestureHold;
    tag.current.animate(
      [{ opacity: 1 }, { opacity: 1, offset: 1 - durations.state / shows }, { opacity: 0 }],
      { duration: shows, fill: "forwards" },
    );
  });
  useLayoutEffect(() => place(), []);
  return (
    <span ref={tag} className={POINTER_TAG} style={pointerTagLook(ink)}>
      <span className="line-clamp-2">{children}</span>
    </span>
  );
}
