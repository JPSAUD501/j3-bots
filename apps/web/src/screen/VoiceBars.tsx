// SPDX-License-Identifier: AGPL-3.0-or-later

/** How far each bar goes with the voice: the ones in the middle the most. */
const REACHES = [0.5, 0.85, 1, 0.75, 0.45] as const;
/** How tall they stand with nobody speaking, and how much a slow wave through them adds. */
const RESTS = 0.24;
const BREATHES = 0.08;

const heightOf = (nth: number) => `--voice-${nth}`;

/**
 * How tall each bar is, from 0 to 1, by the names `VoiceBars` reads, with the
 * person this `loud` and `at` seconds on; `still` where motion is reduced.
 */
export const voiceHeights = (
  loud: number,
  at: number,
  still: boolean,
): ReadonlyArray<readonly [name: string, height: string]> =>
  REACHES.map((reach, nth) => {
    const rests = RESTS + (still ? 0 : BREATHES * Math.sin(3 * at - 0.9 * nth));
    const swings = still ? 1 : 0.7 + 0.3 * Math.sin(15 * at + 2.1 * nth);
    return [heightOf(nth), (rests + (1 - rests) * loud * reach * swings).toFixed(3)];
  });

/** That the person is heard, and how loud: the bar's body moves them (`BarBody.tsx`). */
export function VoiceBars() {
  return (
    <span aria-hidden className="flex h-5 shrink-0 items-center gap-[2.5px]">
      {REACHES.map((reach, nth) => (
        <span
          key={reach}
          className="w-[3px] rounded-full bg-(--skin-ink)"
          style={{ height: `calc(var(${heightOf(nth)}, ${RESTS}) * 100%)` }}
        />
      ))}
    </span>
  );
}
