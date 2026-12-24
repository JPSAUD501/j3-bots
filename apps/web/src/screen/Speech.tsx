// SPDX-License-Identifier: AGPL-3.0-or-later
import { type BotColor, speech, speechColors, speechText } from "@j3-bots/design-tokens";
import type { ScreenBeside, ScreenSpot } from "@j3-bots/desktop-bridge/screen";
import type { CSSProperties } from "react";

/** The room between a note's words and its edge, in px. */
export const NOTE_ROOM = { top: 9, side: 15, bottom: 10 } as const;

/** A note of a bot of this color, on a screen this high: never in the theme's colors (`speech`). */
export const noteLook = (color: BotColor, screenHeight: number): CSSProperties => {
  const { ink, ground } = speechColors(color);
  const { size, line } = speechText(screenHeight);
  return {
    background: ground,
    color: speech.ink,
    border: `${speech.noteEdge}px solid ${ink}`,
    borderRadius: speech.noteRadius,
    boxShadow: speech.noteShadow,
    fontSize: size,
    lineHeight: `${line}px`,
    fontWeight: 500,
  };
};

/** How wide the longest line of `words` is, which their own box is not once they wrap. */
export const longestLine = (words: HTMLElement): number => {
  const inside = document.createRange();
  inside.selectNodeContents(words);
  const lines = [...inside.getClientRects()];
  return Math.max(...lines.map(({ right }) => right)) - Math.min(...lines.map(({ left }) => left));
};

const TURN = { below: 0, right: -90, above: 180, left: 90 } as const;
const HALF = speech.beak / 2;
/** Drawn as for a note below what it points at: from the middle of the note's edge, up to `reach`. */
const SIDES = `L-1.5 ${1.5 - speech.reach}Q0 ${-speech.reach} 1.5 ${1.5 - speech.reach}L${HALF} ${speech.noteEdge / 2}`;

/**
 * The beak of a note `side` of what it is about: the note's own edge drawn
 * out to it. `at` is where its middle meets the note's outer edge, in the
 * element that holds both, which is over the note.
 */
export function Beak({
  color,
  side,
  at,
}: {
  readonly color: BotColor;
  readonly side: ScreenBeside["side"];
  readonly at: ScreenSpot;
}) {
  const { ink, ground } = speechColors(color);
  const edge = speech.noteEdge;
  const sides = `M${-HALF} ${edge / 2}${SIDES}`;
  return (
    <svg
      aria-hidden
      width={1}
      height={1}
      className="pointer-events-none absolute block overflow-visible"
      style={{ left: at.x, top: at.y }}
    >
      <g transform={`rotate(${TURN[side]})`}>
        {/* The note's white edge goes around it too. */}
        <path
          d={sides}
          fill="none"
          stroke={speech.light}
          strokeWidth={edge + 2 * speech.edge}
          strokeLinejoin="round"
          clipPath="inset(-20px -20px 0 -20px)"
        />
        {/* It opens the note's edge where it stands on it. */}
        <path d={`M${-HALF} ${edge + 0.5}V${edge / 2}${SIDES}V${edge + 0.5}Z`} fill={ground} />
        <path d={sides} fill="none" stroke={ink} strokeWidth={edge} strokeLinejoin="round" />
      </g>
    </svg>
  );
}
