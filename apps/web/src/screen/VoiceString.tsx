// SPDX-License-Identifier: AGPL-3.0-or-later
import { springs, springStep, type SpringState } from "@j3-bots/design-tokens";
import { useEffect, useRef } from "react";
import { cn } from "../lib/cn";
import { reducedMotion } from "../lib/motion";
import type { Level } from "../record/level";

const MIDDLE = 16;
/** How far the loudest voice swings it, and how far it hangs while slack, in px. */
const SWING = 11;
const SAG = 8;
/** The level a quiet room reaches, and how much more a loud voice has. */
const ROOM = 0.2;
const VOICE = 0.5;
/** How much of the way to a louder level it goes in a 60th of a second: levels come ten times a second, and it would jump. */
const RISE = 0.3;
/** How much of its loudness it keeps for the next 60th, as `LevelBars` does. */
const KEEPS = 0.82;
/** How fast the voice goes along it to the bot, in radians a second. */
const DRIFT = 16;
/** How long it takes to run back out to the bot, as words leave it the room, in seconds. */
const RUNS_OUT = 0.09;

/** The string over the last `length` px of `width`, from the bot to the microphone. */
const pathOf = (width: number, length: number, sag: number, loud: number, turn: number) => {
  const from = width - length;
  let path = `M${from.toFixed(1)} ${MIDDLE}`;
  for (let x = 2; x < length; x += 2) {
    const along = x / length;
    // Tied at both ends.
    const free = Math.min(1, 1.6 * Math.sin(Math.PI * along));
    // Two swings that never line up, so it reads as a voice and not as a tone.
    const swing = (Math.sin(x / 8 + turn) + 0.35 * Math.sin(x / 4.7 + 2 * turn)) / 1.35;
    const y = MIDDLE + SAG * sag * 4 * along * (1 - along) + SWING * loud * free * swing;
    path += `L${(from + x).toFixed(1)} ${y.toFixed(1)}`;
  }
  return `${path}L${width.toFixed(1)} ${MIDDLE}`;
};

/**
 * What the bot hears the person through: a string from its face to the
 * microphone, as between two tin cans. Slack until what they say is heard,
 * then `taut`, and moved by their voice. It is drawn each frame from `level`,
 * outside React, and all of it goes still as they do: where the bar is in the
 * bot's pictures, the bot waits for a still screen. It is information, not
 * decoration: under reduced motion it stays straight, and grows thicker with
 * the voice.
 */
export function VoiceString({
  level,
  taut,
  color,
}: {
  readonly level: Level;
  readonly taut: boolean;
  /** The bot's, as CSS. */
  readonly color: string;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const line = useRef<SVGPathElement>(null);
  // Kept from one level to the next: the microphone's takes the place of a silent one as it opens.
  const slack = useRef<SpringState>({ x: taut ? 0 : 1, v: 0 });
  useEffect(() => {
    const box = svg.current;
    const path = line.current;
    if (box === null || path === null) return;
    const { frequency, damping } = springs.pop;
    const to = taut ? 0 : 1;
    const reading = level.open();
    let loud = 0;
    let turn = 0;
    let length = 0;
    let shown = "";
    let last = performance.now();
    let frame = 0;
    const draw = () => {
      const now = performance.now();
      const seconds = Math.min(0.1, (now - last) / 1000);
      last = now;
      const still = reducedMotion();
      slack.current = still
        ? { x: to, v: 0 }
        : springStep(slack.current, to, frequency, damping, seconds);
      const heard = Math.min(1, Math.max(0, (reading.read() - ROOM) / VOICE));
      const keeps = (heard > loud ? 1 - RISE : KEEPS) ** (60 * seconds);
      loud = heard + (loud - heard) * keeps;
      turn += DRIFT * seconds;
      const { width } = box.getBoundingClientRect();
      // It gives way to words at once, and runs back out as they go. Its round end stays in the box.
      const whole = width - 1;
      length =
        still || length === 0 || whole < length
          ? whole
          : whole + (length - whole) * Math.exp(-seconds / RUNS_OUT);
      const next = pathOf(width, length, slack.current.x, still ? 0 : loud, turn);
      if (next !== shown) {
        shown = next;
        path.setAttribute("d", next);
      }
      path.style.strokeWidth = still ? (2 + 3 * loud).toFixed(1) : "";
      frame = requestAnimationFrame(draw);
    };
    draw();
    return () => {
      cancelAnimationFrame(frame);
      reading.close();
    };
  }, [level, taut]);
  return (
    <svg
      ref={svg}
      aria-hidden
      className={cn(
        // It comes out of nothing at the microphone's end, and reaches the bot whole.
        "h-8 w-0 min-w-8 flex-1 overflow-visible mask-[linear-gradient(to_left,transparent,black_min(3rem,75%))] transition-colors duration-(--duration-state)",
        !taut && "text-muted-foreground",
      )}
      {...(taut && { style: { color } })}
    >
      <path
        ref={line}
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
