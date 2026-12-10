// SPDX-License-Identifier: AGPL-3.0-or-later
import { type DeliveryTicks as Ticks, deliveryTicksLabel } from "@j3-bots/client-runtime/wording";
import { deliveryTicksArt as art, eases, motion, tickMutedOpacity } from "@j3-bots/design-tokens";
import { useLayoutEffect, useRef } from "react";
import { usePresentation } from "../app/context";
import { cn } from "../lib/cn";
import { play } from "../lib/motion";

/**
 * A tick is one dash of its own length, with a gap a little longer, so a
 * tick drawn in from nothing shows no round end before it starts.
 */
const dashes = (length: number) => `${length} ${length + 2}`;
const drawn = (length: number) => [{ strokeDashoffset: length + 1 }, { strokeDashoffset: 0 }];

/**
 * How far the operator's message got, as a messaging app's ticks (decision
 * 0182), in the ink of what they sit on: a clock, one tick, two, and two at
 * full strength once read. A change as it happens draws the tick it adds and
 * brightens them as they are read; one the message mounts with plays
 * nothing, and under reduced motion neither does a change. In a room they
 * stand for every member the message woke (`room`), which their name says.
 */
export function DeliveryTicks({
  ticks,
  room,
  className,
}: {
  readonly ticks: Ticks;
  readonly room: boolean;
  readonly className?: string;
}) {
  const { i18n } = usePresentation();
  const label = deliveryTicksLabel(ticks, room, i18n);
  const svg = useRef<SVGSVGElement>(null);
  const first = useRef<SVGPathElement>(null);
  const second = useRef<SVGPathElement>(null);
  const shown = useRef(ticks);
  useLayoutEffect(() => {
    const before = shown.current;
    shown.current = ticks;
    if (before === ticks) return;
    const draw = { duration: motion.slow, easing: eases.out };
    if (before === "sending" && first.current !== null) {
      play(first.current, drawn(art.first.length), draw);
    }
    const two = ticks === "received" || ticks === "read";
    if (two && (before === "sending" || before === "sent") && second.current !== null) {
      play(second.current, drawn(art.second.length), draw);
    }
    if (ticks === "read" && svg.current !== null) {
      play(svg.current, [{ opacity: tickMutedOpacity }, { opacity: 1 }], {
        duration: motion.state,
        easing: eases.out,
      });
    }
  }, [ticks]);
  const checks = ticks !== "sending";
  return (
    <svg
      ref={svg}
      role="img"
      aria-label={label}
      viewBox={`0 0 ${art.width} ${art.height}`}
      width={art.width}
      height={art.height}
      fill="none"
      stroke="currentColor"
      strokeWidth={art.stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ opacity: ticks === "read" ? 1 : tickMutedOpacity }}
      className={cn("shrink-0", className)}
    >
      <title>{label}</title>
      {!checks && (
        <>
          <circle cx={art.clock.cx} cy={art.clock.cy} r={art.clock.r} />
          <path d={art.clock.hands} />
        </>
      )}
      {checks && <path ref={first} d={art.first.d} strokeDasharray={dashes(art.first.length)} />}
      {checks && ticks !== "sent" && (
        <path ref={second} d={art.second.d} strokeDasharray={dashes(art.second.length)} />
      )}
    </svg>
  );
}
