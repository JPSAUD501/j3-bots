// SPDX-License-Identifier: AGPL-3.0-or-later
import { springStep, type SpringState } from "@j3-bots/design-tokens";

// The one eye of a surface made of the bot itself, as Helping Hand's bar and
// quick access's head are: a lens as its avatar has, larger than an avatar of
// that size would draw it, as it is all there is of the face. It is drawn in a
// box of `EYE` px around its middle.

/** What the eye says the bot is at. */
export type Mood =
  | "opening"
  | "listening"
  | "thinking"
  | "doing"
  | "telling"
  | "asking"
  | "yours"
  | "done"
  | "resting"
  | "typing"
  | "deaf"
  | "problem";

export const EYE = 26;
export const LENS = 11.5;

/** How the eye is drawn. */
export interface EyeLook {
  /** Where it looks, from -1 to 1 each way. */
  readonly x: number;
  readonly y: number;
  /** How far its lid is closed, from 0 to 1, and how that is turned, in degrees. */
  readonly lid: number;
  readonly turned: number;
  /** The pupil's radius, in px. */
  readonly pupil: number;
  /** 1 where the eye is a smile instead of a lens. */
  readonly smile: number;
}

const OPEN: EyeLook = { x: 0, y: 0.35, lid: 0, turned: 0, pupil: 5.8, smile: 0 };

const LOOKS: Readonly<Record<Mood, EyeLook>> = {
  opening: { ...OPEN, y: 0.6, lid: 0.35, pupil: 5 },
  listening: OPEN,
  thinking: { ...OPEN, x: 0.7, y: -0.6, lid: 0.18, pupil: 4.8 },
  doing: { ...OPEN, x: -0.75, y: 0.9, lid: 0.22, pupil: 5 },
  telling: { ...OPEN, y: 0.85, pupil: 5.4 },
  asking: { ...OPEN, y: 0.1, pupil: 6.4 },
  yours: { ...OPEN, y: 0.8, pupil: 5.4 },
  done: { ...OPEN, smile: 1 },
  resting: { ...OPEN, lid: 0.28, pupil: 5.2 },
  typing: { ...OPEN, x: 0.9, y: 0.1, pupil: 5.2 },
  deaf: { ...OPEN, y: 0.5, lid: 0.56, pupil: 4.8 },
  problem: { ...OPEN, y: 0.5, lid: 0.42, turned: -14, pupil: 4 },
};

/** Where its work makes the eye go from side to side, and how long it stays at each, in seconds. */
const SCANS: Partial<Record<Mood, number>> = { thinking: 1.1, doing: 0.62 };
/** The moods in which it follows the pointer that comes near: it has nothing else to look at. */
const FOLLOWS: ReadonlySet<Mood> = new Set(["listening", "resting", "opening", "deaf"]);
const BLINK = 0.13;
/** How long it stays open between one blink and the next, in seconds: uneven, as eyes are. */
const OPEN_FOR = [3.1, 5.4, 2.7, 4.6, 3.6, 5.9, 4.1] as const;
/** How much wider the loudest voice opens the pupil, in px. */
const WIDENS = 1.8;
const SPRING = { frequency: 4.2, damping: 0.8 };
const LID_SPRING = { frequency: 8, damping: 0.95 };

/** A point the eye looks at, from -1 to 1 each way. */
export interface Gaze {
  readonly x: number;
  readonly y: number;
}

const KEYS = ["x", "y", "lid", "turned", "pupil", "smile"] as const;
/** What does not show while it is shut. */
const UNDER_LID = ["x", "y", "turned", "pupil"] as const;

/** The eye as it goes from one mood to the next, for as long as it shows. */
export const makeEye = (first: Mood) => {
  let mood = first;
  /** How long it has been in this mood, and until its next blink. */
  let spent = 0;
  let blinks = 2.4;
  let blinked = 0;
  /** The mood it opens in, while it is shut for another bot. */
  let opensIn: Mood | null = null;
  const states = new Map<(typeof KEYS)[number], SpringState>(
    KEYS.map((key) => [key, { x: LOOKS[first][key], v: 0 }]),
  );
  const frame = (): EyeLook => {
    const at = (key: (typeof KEYS)[number]) => states.get(key)?.x ?? 0;
    return {
      x: at("x"),
      y: at("y"),
      lid: at("lid"),
      turned: at("turned"),
      pupil: at("pupil"),
      smile: Math.min(1, Math.max(0, at("smile"))),
    };
  };
  return {
    feel: (next: Mood) => {
      if (opensIn !== null) opensIn = next;
      else if (next !== mood) {
        mood = next;
        spent = 0;
      }
    },
    /** Another bot looks out of it: it shuts as it is, and opens in `next`. */
    become: (next: Mood) => {
      blinks = 0;
      opensIn = next;
    },
    /** It `seconds` later, with the person this `loud`, from 0 to 1, and their pointer at `gaze`. */
    step: (seconds: number, loud: number, gaze: Gaze | null): EyeLook => {
      /** Shut, it takes the other bot's look. */
      let unseen = false;
      spent += seconds;
      blinks -= seconds;
      if (blinks < -BLINK) {
        blinked += 1;
        blinks = OPEN_FOR[blinked % OPEN_FOR.length] ?? 0;
        if (opensIn !== null) {
          mood = opensIn;
          opensIn = null;
          spent = 0;
          unseen = true;
        }
      }
      const look = LOOKS[mood];
      const stays = SCANS[mood];
      const side = stays !== undefined && Math.floor(spent / stays) % 2 === 1 ? -1 : 1;
      const at = gaze !== null && FOLLOWS.has(mood) ? gaze : { x: look.x * side, y: look.y };
      const to: EyeLook = {
        ...look,
        ...at,
        lid: blinks < 0 ? 1 : look.lid,
        pupil: look.pupil + WIDENS * loud,
        // A smile has no lid to shut: it goes as the lid comes down.
        smile: opensIn === null ? look.smile : 0,
      };
      if (unseen) for (const key of UNDER_LID) states.set(key, { x: to[key], v: 0 });
      for (const key of KEYS) {
        const { frequency, damping } = key === "lid" ? LID_SPRING : SPRING;
        const from = states.get(key) ?? { x: to[key], v: 0 };
        states.set(key, springStep(from, to[key], frequency, damping, seconds));
      }
      return frame();
    },
    /** It at rest in its mood, where nothing moves. */
    still: (loud: number): EyeLook => {
      mood = opensIn ?? mood;
      opensIn = null;
      const look = LOOKS[mood];
      for (const key of KEYS) states.set(key, { x: look[key], v: 0 });
      return { ...look, pupil: look.pupil + WIDENS * loud };
    },
  };
};
