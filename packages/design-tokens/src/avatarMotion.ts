// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The avatar's model: the states a bot's avatar shows, the pose each state
 * holds, the life each bot has on its own seeded clock, how it answers the
 * pointer and a press, and how one state turns into the next. Everything here
 * is pure: a renderer keeps an `AvatarSim`, steps it once a frame with
 * `stepAvatar`, and draws `avatarFace(sim)` through `avatarFrame`
 * (`avatar.ts`). Under reduced motion it steps it with `restAvatar` and draws
 * `restingFace`: the state's still form, breathing slowly and blinking. Off
 * screen, or while a turn is stalled, it draws `stillFace`: every state has a
 * still form that says the same, and a stalled turn's has no signal.
 *
 * This is the one place an avatar moves from. Every part has one channel here
 * (the body's height, its squash, its lean, its spin and its shift aside, the
 * antenna's lag, the eye's gaze, its pupil and lids, the light), and nothing
 * else writes them:
 *
 * - On the ground the body rides `pop`; in the air it falls as a thrown thing
 *   does (`AIR`). Its squash and stretch ride a spring of their own (`JELLY`),
 *   so a landing jiggles. The lean and the shift ride `soft`, the antenna's
 *   tip and the light `pop`, the gaze a quick spring between glances and
 *   `slide` while it thinks. Each is the spring's own solution (`springStep`),
 *   so a frame of any length draws the same motion.
 * - What an avatar does, a hop, a happy squint, a glance around, is an *act*:
 *   a few beats, each a set of targets the channels travel toward. A new act
 *   takes the place of the one under way, and the channels carry on from where
 *   they are, at the speed they have. So nothing an avatar does resets it, and
 *   doing the same thing ten times in a second adds up to no more than once.
 * - Nothing it does by itself loops: its breath, its weight and its eye drift
 *   on smooth seeded noise (`avatarNoise`), its blinks and acts come at
 *   irregular times, and no act it picks by itself comes twice running.
 * - What it does by itself follows its bearing (`setAvatarBearing`,
 *   `avatarPersonality.ts`): its temperament sets its tempo, its attention
 *   and how much it shows; a mood shows in its eye and how it stands; a kind
 *   of work has a pose of its own; and late at night an idle bot is drowsier.
 *
 * The functions a frame runs are worklets, so the mobile app runs them on the
 * UI thread; elsewhere the directive is an ordinary string. As the app builds
 * a worklet, it takes the values it uses from where it is declared, so each
 * one here comes after everything of this file it uses
 * (apps/mobile/src/worklets.test.ts).
 */
import {
  avatarSparkles,
  avatarViewBox,
  type AvatarFace,
  type AvatarLight,
  type AvatarSignal,
} from "./avatar.ts";
import {
  moodLooks,
  plainBearing,
  temperTraits,
  workLooks,
  type AvatarBearing,
  type AvatarMoodName,
  type AvatarWork,
  type MoodLook,
  type TemperTraits,
} from "./avatarPersonality.ts";
import type { AvatarShapeName } from "./names.ts";
import { springs, springStep, stage, type SpringState } from "./springs.ts";

export const avatarStates = [
  "idle",
  "thinking",
  "working",
  "waiting",
  "blocked",
  "unread",
  "speaking",
  "listening",
  "offline",
] as const;

/** What a bot's avatar shows. Every state reads in its still form alone. */
export type AvatarState = (typeof avatarStates)[number];

/** A seed for a bot's variation, the same on every device and every run: a hash of its id. */
export function avatarSeed(id: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** What a state holds still, as the eased parts of its face reach it. */
interface Pose {
  readonly lidTop: number;
  readonly lidBottom: number;
  readonly pupil: number;
  readonly antennaAngle: number;
  readonly antennaLength: number;
  readonly tilt: number;
  readonly squash: number;
  readonly eyeLift: number;
  /** The smile under the eye, 0 to 1. */
  readonly smile: number;
  readonly lightScale: number;
  /** A shut eye, bent by `curve` and tilted by `roll`, for the states that close it. */
  readonly shut: { readonly curve: number; readonly roll: number } | null;
  readonly light: AvatarLight;
  readonly signal: AvatarSignal | null;
}

const pose = (p: Partial<Pose>): Pose => ({
  lidTop: 0,
  lidBottom: 0,
  pupil: 6.2,
  antennaAngle: 8,
  antennaLength: 17,
  tilt: 0,
  squash: 0,
  eyeLift: 0,
  smile: 0,
  lightScale: 1,
  shut: null,
  light: "body",
  signal: null,
  ...p,
});

/**
 * Each state's pose. The eye does the feeling: it narrows on the work, goes
 * wide when the bot needs the operator, smiles when there is news, and shuts
 * when the bot is stuck or asleep. The antenna's light is the status light.
 */
const POSES: Readonly<Record<AvatarState, Pose>> = {
  idle: pose({}),
  thinking: pose({ lidTop: 0.3, pupil: 5.4, antennaAngle: -16, tilt: -5, signal: "dots" }),
  working: pose({
    lidTop: 0.46,
    lidBottom: 0.32,
    pupil: 5.2,
    antennaAngle: 30,
    antennaLength: 16,
    tilt: 5,
    signal: "ring",
  }),
  waiting: pose({
    pupil: 8.6,
    antennaAngle: 0,
    antennaLength: 22,
    tilt: -7,
    light: "waiting",
    signal: "ping",
  }),
  blocked: pose({
    shut: { curve: 0, roll: 10 },
    antennaAngle: 78,
    antennaLength: 15,
    tilt: 3,
    squash: 0.07,
    light: "blocked",
  }),
  unread: pose({
    pupil: 7.2,
    smile: 0.8,
    antennaAngle: -10,
    antennaLength: 18,
    light: "foreground",
    lightScale: 1.3,
  }),
  speaking: pose({ lidTop: 0.06, pupil: 6.4, antennaAngle: 6, eyeLift: -3, signal: "arcs" }),
  // Recording the operator's screen: the eye wide on them, the head turned
  // to hear, the antenna up, and no signal of its own (decision 0098).
  listening: pose({ pupil: 8.2, antennaAngle: -6, antennaLength: 20, tilt: 6, eyeLift: -1.5 }),
  offline: pose({
    shut: { curve: -5, roll: 0 },
    antennaAngle: 84,
    antennaLength: 11,
    squash: 0.05,
  }),
};

/** A bot's own manner, from its seed: how it leans its antenna, how fast it breathes, where it rests its eye. */
export interface AvatarTraits {
  readonly lean: number;
  /** Seconds a breath takes, on average: its pace drifts about this. */
  readonly breath: number;
  readonly gazeX: number;
  readonly gazeY: number;
  /** Where its loops start, so no two bots move in step. */
  readonly phase: number;
  /** The seed of its noise (`avatarNoise`), so no two bots drift alike. */
  readonly noise: number;
}

/** No manner of its own: a still image's, and a preview's before it has a seed. */
export const plainTraits: AvatarTraits = {
  lean: 0,
  breath: 4,
  gazeX: 0,
  gazeY: 0,
  phase: 0,
  noise: 0,
};

/** The next number of the seeded sequence and the state after it (mulberry32). */
export function seededDraw(state: number): readonly [number, number] {
  "worklet";
  const next = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(next ^ (next >>> 15), 1 | next);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return [((t ^ (t >>> 14)) >>> 0) / 4294967296, next];
}

/** A number from -1 to 1 for the whole number `i`, the same for the same `seed`. */
function lattice(i: number, seed: number): number {
  "worklet";
  let h = Math.imul(i ^ seed, 0x27d4eb2d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  return ((h >>> 0) / 4294967296) * 2 - 1;
}

/**
 * Smooth seeded noise, -1 to 1, at `t`: it drifts from one value to the next
 * each whole step of `t` and never comes round to where it was, which is what
 * keeps an avatar's breath and weight from looping where a sine would.
 */
export function avatarNoise(t: number, seed: number): number {
  "worklet";
  const i = Math.floor(t);
  const f = t - i;
  const u = f * f * (3 - 2 * f);
  return lattice(i, seed) * (1 - u) + lattice(i + 1, seed) * u;
}

const REST: SpringState = { x: 0, v: 0 };

/**
 * The air. Off the ground the body falls at `gravity`, in the avatar's
 * 100-unit box per second squared, so a bot of any size hangs as long: a hop
 * of 9 units lasts a quarter of a second, and the drop of an entrance half a
 * second. It leaves the ground only when the spring throws it up faster than
 * `takeoff`; anything gentler stays a wobble on the ground. However often it
 * is thrown, it never rises past `ceiling`.
 */
const AIR = { gravity: 1100, takeoff: 20, ceiling: 22 } as const;

/**
 * The spring its squash and stretch ride: a little looser than `pop`, so a
 * landing or a press lets go with a jiggle that settles in half a second.
 * `landing` is how much squash a landing at a given speed gives, per unit of
 * speed.
 */
const JELLY = { frequency: 4.6, damping: 0.5, landing: 0.0035 } as const;

/** The quick spring the eye jumps between glances on, as an eye does, and settles at once. */
const GLANCE = { frequency: 6, damping: 0.9 } as const;

/** How far an entrance drops, in the avatar's units: `stage.drop` times its own height, and `stage.rowDrop` in a list. */
const DROP = stage.drop * avatarViewBox.size;
const ROW_DROP = stage.rowDrop * avatarViewBox.size;

/** The speed, upward, that carries the body `height` units off the ground. */
function launchSpeed(height: number): number {
  "worklet";
  return Math.sqrt(2 * AIR.gravity * height);
}

/** The body's height: where it is, how fast, and whether it is in the air. */
interface Body {
  readonly x: number;
  readonly v: number;
  readonly air: boolean;
  /** How fast it came down onto the ground during the step, 0 if it did not. */
  readonly landed: number;
}

/**
 * The body after `seconds`, held toward `to` on the ground (0, or how deep a
 * press or a duck holds it down). Its flight and its landing are solved, not
 * stepped: the moment it meets the ground or leaves it falls inside the step,
 * wherever the frame ends.
 */
function moveBody(from: SpringState, inAir: boolean, to: number, seconds: number): Body {
  "worklet";
  const { frequency, damping } = springs.pop;
  const turn = 2 * Math.PI * frequency * Math.sqrt(1 - damping * damping);
  const decay = damping * 2 * Math.PI * frequency;
  let x = from.x;
  let v = from.v;
  let air = inAir;
  let landed = 0;
  let left = seconds;
  // A landing and a rebound may share a step; a handful of passes covers any step.
  for (let pass = 0; pass < 6 && left > 1e-6; pass++) {
    if (air) {
      const fall = (-v + Math.sqrt(Math.max(0, v * v - 2 * AIR.gravity * x))) / AIR.gravity;
      if (fall > left) {
        x += v * left + (AIR.gravity * left * left) / 2;
        v += AIR.gravity * left;
        left = 0;
      } else {
        v += AIR.gravity * fall;
        landed = Math.max(landed, v);
        x = 0;
        air = false;
        left -= fall;
      }
      continue;
    }
    if (to <= 0) {
      // On the ground with nothing holding it down: when does the spring bring it back up to 0?
      const swing = (v + decay * x) / turn;
      let angle = Math.atan2(-x, swing);
      if (angle <= 1e-9) angle += Math.PI;
      const rise = angle / turn;
      if (rise < left) {
        const at = springStep({ x, v }, 0, frequency, damping, rise);
        if (at.v < -AIR.takeoff) {
          x = 0;
          v = at.v;
          air = true;
          left -= rise;
          continue;
        }
      }
    }
    const next = springStep({ x, v }, Math.max(0, to), frequency, damping, left);
    x = next.x;
    v = next.v;
    left = 0;
  }
  return { x, v, air, landed };
}

/**
 * The body thrown up to rise `height`. It leaves the ground at once, its
 * squash easing out behind it. Its speed is set, never added to, and less the
 * higher it already is, so being thrown again in the air is one more small
 * bounce and never a climb.
 */
function launch(body: SpringState, air: boolean, height: number): SpringState {
  "worklet";
  const room = air ? Math.min(1, Math.max(0, 1 + body.x / AIR.ceiling)) : 1;
  return { x: Math.min(0, body.x), v: Math.min(body.v, -launchSpeed(height) * room) };
}

/**
 * One beat of an act: until when it lasts, in seconds from the act's start,
 * and what it asks of the channels meanwhile. What a beat leaves out stays
 * the state's own. Sideways values (`lean`, `flick`, `shift`, a look's x) are
 * mirrored when the act plays to the other side.
 */
export interface AvatarBeat {
  readonly until: number;
  /** Leaves the ground as the beat begins, to rise this high. */
  readonly launch?: number;
  /** Turns all the way round this many times, starting as the beat begins. */
  readonly spin?: number;
  /** Squash given a push as the beat begins, per second: positive squashes, negative stretches. */
  readonly kick?: number;
  /** Held this deep into the ground, which squashes it. */
  readonly duck?: number;
  /** A lean, in degrees. */
  readonly lean?: number;
  /** A quick shake from side to side, this many degrees each way. */
  readonly shake?: number;
  /** A slow sway from side to side, this many degrees each way. */
  readonly sway?: number;
  /** Moved aside by this much. */
  readonly shift?: number;
  /** Stretched taller by this share of its height. */
  readonly tall?: number;
  /** The smile under the eye, 0 to 1. */
  readonly smile?: number;
  /** The eye shut glad, a dark ∩ with the smile under it, 0 to 1. */
  readonly happy?: number;
  /** The closed eye squeezed into a laugh, 0 to 1: a thick dark ^ in place of the arc. */
  readonly laugh?: number;
  /** The eye dizzy, 0 to 1. */
  readonly dizzy?: number;
  /** The blush showing, 0 to 1. */
  readonly blush?: number;
  /** The upper lid, in place of the state's. */
  readonly lid?: number;
  /** The lower lid, in place of the state's. */
  readonly lidBottom?: number;
  /** The mouth open, 0 to 1. */
  readonly mouth?: number;
  /** The pupil wider by this much. */
  readonly wide?: number;
  /** The antenna longer by this much. */
  readonly perk?: number;
  /** The antenna's tip thrown this far aside. */
  readonly flick?: number;
  /** Where the eye looks, in place of the state's look and of the pointer. */
  readonly look?: readonly [number, number];
  /** The whole body larger by this share. */
  readonly swell?: number;
}

type Beat = AvatarBeat;

/**
 * A pose an avatar is held in from outside until it is let go (`poseAvatar`):
 * what a beat asks of the face and body, kept for as long as it is held. What
 * starts with a beat (a launch, a spin, a push) has no place in a pose.
 */
export type AvatarPose = Omit<AvatarBeat, "until" | "launch" | "spin" | "kick">;

/** An act: one of the avatar's own, or beats given from outside (`playAvatar`). */
type Act = ActName | ReadonlyArray<Beat>;

/**
 * The giggle's laugh, which hops the whole body: it leans back `lean` degrees
 * and leaves the ground three times (`hops`, each `hop` seconds, at `at`
 * seconds into the laugh, `height` units up), rocking `rock` degrees to one
 * side and then the other with each, stretched up to `stretch` of its height
 * in the air, never squashed. The eye rises `eyeLift`, the antenna's tip whips
 * `whip` units from side to side and calms, and `sparkles` seconds in a burst
 * of sparkles flies off the top (`avatarSparkles`). By `settle` seconds the
 * body is back where it was.
 */
export const avatarGiggle = {
  hops: [
    { at: 0.04, height: 9 },
    { at: 0.22, height: 9 },
    { at: 0.4, height: 7 },
  ],
  hop: 0.17,
  lean: 6,
  rock: 4,
  stretch: 0.03,
  eyeLift: 2,
  whip: 9,
  sparkles: 0.1,
  settle: 0.95,
} as const;

/**
 * A share, 0 to 1, that comes on over the first 0.1 s, holds to 0.52 s and goes
 * back to nothing by `end`, a little past it on the way.
 */
function heldBack(seconds: number, end: number): number {
  "worklet";
  const ease = (n: number) => {
    const c = Math.min(1, Math.max(0, n));
    return c * c * (3 - 2 * c);
  };
  if (seconds < 0.1) return ease(seconds / 0.1);
  if (seconds < 0.52) return 1;
  const s = (seconds - 0.52) / (end - 0.52);
  const past = Math.min(1, Math.max(0, s * 1.25 - 1));
  return 1 - ease(s * 1.25) - 0.18 * Math.sin(Math.PI * past * 4) * (1 - s);
}

/** What the giggle adds to the body `seconds` into it; nothing before or after it. */
function giggleAt(seconds: number): {
  readonly rise: number;
  readonly lean: number;
  readonly stretch: number;
  readonly eyeLift: number;
  readonly whip: number;
} {
  "worklet";
  const { hops, hop, lean, rock, stretch, eyeLift, whip, settle } = avatarGiggle;
  if (seconds <= 0 || seconds >= settle) {
    return { rise: 0, lean: 0, stretch: 0, eyeLift: 0, whip: 0 };
  }
  let rise = 0;
  let rocked = 0;
  for (let i = 0; i < hops.length; i++) {
    const { at, height } = hops[i] ?? hops[0];
    const into = (seconds - at) / hop;
    if (into <= 0 || into >= 1) continue;
    const up = Math.sin(Math.PI * into);
    rise += height * up;
    rocked += up * rock * (i % 2 === 0 ? 1 : -1);
  }
  const back = heldBack(seconds, settle);
  return {
    rise,
    lean: back * lean + rocked,
    stretch: stretch * Math.min(1, rise / 4),
    eyeLift: back * eyeLift,
    whip: whip * Math.sin(seconds * 34) * Math.max(0, 1 - seconds / (settle - 0.05)),
  };
}

/**
 * Everything an avatar does besides holding its state's pose. A press, a
 * change in the app or its own idle clock starts one; the next one replaces it.
 */
const ACTS = {
  // What taps in a row get back, one step further each time (`tapLadder`).
  hop: [
    { until: 0.07, duck: 4.5, wide: 0.6 },
    { until: 0.75, launch: 9, happy: 1 },
  ],
  boing: [
    { until: 0.09, duck: 6.5 },
    { until: 0.22, launch: 5, tall: 0.05, wide: 1 },
    { until: 0.8, smile: 1, lid: 0, flick: 5 },
  ],
  // The laugh itself moves the body (`avatarGiggle`); its beats are the eye's, and the
  // last one waits for the body to come back.
  giggle: [{ until: 0.7, happy: 1, laugh: 1 }, { until: avatarGiggle.settle }],
  twirl: [
    { until: 0.1, duck: 5 },
    { until: 0.75, launch: 12, spin: 1, happy: 1, tall: 0.03 },
    { until: 1.15, smile: 1, lid: 0 },
  ],
  blush: [
    { until: 0.12, duck: 3 },
    { until: 0.7, happy: 1, blush: 1, lean: 5, shift: 2 },
    { until: 1.3, smile: 1, lid: 0, blush: 1, look: [0.5, 0.25] },
  ],
  dizzy: [
    { until: 0.08, duck: 4 },
    { until: 2.3, dizzy: 1, lid: 0.3, sway: 6 },
    { until: 2.65, shake: 9, duck: 2, lid: 0.5 },
    { until: 3, lid: 0, wide: 0.6 },
  ],
  // Let go after a long press: it leaps with all it gathered.
  leap: [
    { until: 0.05, duck: 2 },
    { until: 1.1, launch: 18, spin: 1, happy: 1, tall: 0.05, flick: 6 },
    { until: 1.6, smile: 1, lid: 0 },
  ],
  // A tap on a bot stuck on an error: it notices, without cheer.
  meh: [{ until: 0.12, duck: 2, lean: 2.5 }, { until: 0.3, lean: -2.5 }, { until: 0.5 }],
  // The pointer comes over it: it notices; or it wakes, if it was dozing.
  perk: [{ until: 0.5, tall: 0.05, wide: 1.4, perk: 3.5, lid: 0 }],
  wake: [
    { until: 0.08, tall: 0.07, wide: 1.8, perk: 5, lid: 0 },
    { until: 0.5, wide: 0.8, lid: 0 },
  ],
  // What the app asks for.
  call: [
    { until: 0.07, duck: 3.5 },
    { until: 0.5, launch: 8, wide: 1 },
  ],
  callLean: [{ until: 0.55, lean: 7, shift: 2, wide: 1.2, perk: 3, tall: 0.03 }, { until: 0.9 }],
  callWave: [
    { until: 0.12, flick: 7, perk: 3 },
    { until: 0.24, flick: -7, perk: 3 },
    { until: 0.36, flick: 6 },
    { until: 0.5, flick: -4 },
    { until: 0.7 },
  ],
  wave: [
    { until: 0.06, duck: 2.5 },
    { until: 0.45, launch: 5, smile: 1 },
  ],
  nod: [
    { until: 0.13, duck: 3.2, lean: 2.5, lid: 0.35 },
    { until: 0.3, lid: 0 },
  ],
  type: [
    { until: 0.07, duck: 1.8, look: [0, 0.85] },
    { until: 1.1, look: [0, 0.85] },
  ],
  morph: [
    { until: 0.1, duck: 7, lid: 0.9 },
    { until: 0.6, launch: 6, wide: 1.2, lid: 0 },
  ],
  // Good news: one of three, never the one before (`CHEERS`).
  cheer: [
    { until: 0.08, duck: 5 },
    { until: 0.3, launch: 13, happy: 1, tall: 0.04, flick: 4 },
    { until: 1.1, happy: 1, smile: 1 },
  ],
  cheerSpin: [
    { until: 0.1, duck: 6 },
    { until: 0.9, launch: 14, spin: 1, happy: 1, flick: 5 },
    { until: 1.3, smile: 1, lid: 0 },
  ],
  hum: [
    { until: 0.32, happy: 1, lean: 3, duck: 1.2 },
    { until: 0.64, happy: 1, lean: -3 },
    { until: 0.96, happy: 1, lean: 3, duck: 1.2 },
    { until: 1.28, happy: 1, lean: -3 },
    { until: 1.5, smile: 1 },
  ],
  // An entrance: it looks down as it falls, then up and around, pleased to be here.
  fall: [{ until: 4, look: [0, 0.9], wide: 1.6, lid: 0 }],
  greet: [
    { until: 0.45, look: [0, -0.35], wide: 1.2, lid: 0 },
    { until: 1.3, smile: 1, lid: 0 },
  ],
  // A change of state, each in its own way.
  tip: [{ until: 0.28, lean: -3.5 }],
  duck: [{ until: 0.16, duck: 3.2 }],
  slump: [{ until: 0.5, duck: 5, lid: 0 }],
  // Stuck on an error, now and then it sighs.
  sigh: [{ until: 0.7, tall: 0.04 }, { until: 1.8, duck: 3.5, mouth: 0.4 }, { until: 2.1 }],
  // Its little ones (`littleOnes.ts`): it braces and wobbles before they come out, springs up off
  // each one, stretches up to meet one that comes home, and takes it in.
  brace: [
    { until: 0.17, duck: 12, look: [0, 0.95], lid: 0.42 },
    { until: 0.255, duck: 8, lean: 12, look: [0, 0.95], lid: 0.42 },
    { until: 0.34, duck: 12, lean: -11, look: [0, 0.95], lid: 0.42 },
    { until: 0.42, duck: 9, lean: 7, look: [0, 0.95], lid: 0.42 },
    { until: 0.9, duck: 11, look: [0, 0.95], lid: 0.42 },
  ],
  pop: [
    { until: 0.16, launch: 2.6, look: [0, 0.95], wide: 0.8, flick: 5, lid: 0.2 },
    { until: 0.36, duck: 9, look: [0, 0.95], lid: 0.42 },
  ],
  reach: [{ until: 0.8, tall: 0.07, look: [0, 0.95], lid: 0, wide: 0.5, perk: 2 }],
  gulp: [
    { until: 0.07, tall: 0.09, lid: 0.6 },
    { until: 0.2, duck: 8, lid: 0.6, swell: 0.1 },
    { until: 0.8, smile: 1, lid: 0, look: [0.3, -0.2] },
  ],
  // A routine's step it did ended: a smile a moment.
  smile: [{ until: 0.9, smile: 1, lid: 0 }],
  sulk: [
    { until: 0.12, duck: 4.5, lid: 0.6, swell: 0.04 },
    { until: 0.65, lid: 0.55, look: [0.2, 0.75] },
  ],
  // Idle life: what any bot does now and then, and what some shapes are fondest of (`avatarFavorites`).
  around: [
    { until: 0.55, look: [-0.85, -0.05] },
    { until: 1.2, look: [0.85, -0.1] },
    { until: 1.5, look: [0, -0.1] },
  ],
  stretch: [
    { until: 0.75, tall: 0.07, lid: 0.55, perk: 3 },
    { until: 0.95, duck: 2 },
  ],
  flick: [
    { until: 0.1, flick: 6 },
    { until: 0.22, flick: -5 },
  ],
  tilt: [{ until: 1.3, lean: 5.5, look: [0.5, -0.3] }],
  bounce: [
    { until: 0.06, duck: 2.5 },
    { until: 0.4, launch: 3.5 },
  ],
  peek: [
    { until: 0.3, shift: 2, lean: 3, look: [0.7, 0.1] },
    { until: 1.3, shift: 2, lean: 3, look: [0.75, 0.15], wide: 0.6 },
    { until: 1.6 },
  ],
  perkUp: [
    { until: 0.15, perk: 5, wide: 1, flick: 4 },
    { until: 0.55, perk: 3 },
  ],
  wobble: [{ until: 0.05, kick: -0.9 }, { until: 0.6 }],
  wink: [
    { until: 0.35, lid: 0.85, look: [0.6, -0.1], smile: 0.6, lean: 3 },
    { until: 0.7, lid: 0, smile: 0.4 },
  ],
  shuffle: [
    { until: 0.45, shift: 3, lean: 2.5 },
    { until: 0.9, shift: -2, lean: -2 },
    { until: 1.1 },
  ],
  tapDance: [
    { until: 0.08, duck: 2 },
    { until: 0.22, launch: 2.5, lean: 3 },
    { until: 0.3, duck: 2 },
    { until: 0.44, launch: 2.5, lean: -3 },
    { until: 0.62 },
  ],
  preen: [
    { until: 0.7, tall: 0.06, lean: -3, look: [-0.6, -0.4], lid: 0.3, smile: 0.6 },
    { until: 0.95 },
  ],
  fidget: [
    { until: 0.12, shift: 1.6 },
    { until: 0.24, shift: -1.6 },
    { until: 0.36, shift: 1 },
    { until: 0.5 },
  ],
  drift: [
    { until: 1.6, shift: 4, lean: 4, look: [0.5, -0.2] },
    { until: 3.2, shift: -3, lean: -3, look: [-0.4, -0.2] },
  ],
  scan: [
    { until: 0.35, look: [-0.8, 0] },
    { until: 0.7, look: [0.8, 0] },
    { until: 0.9, look: [0, 0] },
  ],
  // Dozing, after a long while with nothing to do.
  yawn: [
    { until: 0.6, tall: 0.06, lid: 0.45, mouth: 0.8 },
    { until: 1.5, tall: 0.07, lid: 0.75, mouth: 1 },
    { until: 1.9, duck: 2.5, lid: 0.35 },
  ],
  nodOff: [
    { until: 1.3, lid: 0.82, lean: 4, duck: 1.6 },
    { until: 1.42, lid: 0, tall: 0.04, wide: 1.2, perk: 2 },
    { until: 1.9, lid: 0.3 },
  ],
  // Its signature moments (decision 0189), each three ways: for a calm bot, most bots and a
  // lively one (`tempered`). A big task it was asked for, done: it stands tall, pleased.
  doneCalm: [
    { until: 0.6, tall: 0.06, lid: 0, wide: 0.6, perk: 3, look: [0, -0.45] },
    { until: 1.7, tall: 0.05, smile: 1, lid: 0.2, perk: 3, look: [0, -0.35] },
    { until: 2.1 },
  ],
  done: [
    { until: 0.1, duck: 5 },
    { until: 0.6, launch: 10, happy: 1, tall: 0.04, flick: 4 },
    { until: 1.6, smile: 1, lid: 0, tall: 0.04, perk: 3, look: [0, -0.3] },
  ],
  doneLively: [
    { until: 0.1, duck: 6 },
    { until: 0.85, launch: 14, spin: 1, happy: 1, flick: 6 },
    { until: 0.95, duck: 3 },
    { until: 1.35, launch: 6, happy: 1 },
    { until: 2, smile: 1, lid: 0, perk: 3 },
  ],
  // Its first task, done: it looks itself over, surprised, then it is pleased.
  firstCalm: [
    { until: 0.7, look: [0, 0.75], wide: 1.4, lid: 0 },
    { until: 1.7, look: [0, -0.2], tall: 0.05, smile: 1, blush: 0.6, lid: 0 },
    { until: 2.1 },
  ],
  first: [
    { until: 0.6, look: [0, 0.75], wide: 1.6, lid: 0 },
    { until: 0.7, duck: 4 },
    { until: 1.2, launch: 8, happy: 1, blush: 0.8 },
    { until: 1.9, smile: 1, blush: 0.8, lid: 0 },
  ],
  firstLively: [
    { until: 0.5, look: [0, 0.75], wide: 1.8, lid: 0 },
    { until: 0.6, duck: 5 },
    { until: 1.2, launch: 12, spin: 1, happy: 1, blush: 1 },
    { until: 1.9, smile: 1, blush: 1, lid: 0, flick: 4 },
  ],
  // A round count of tasks: it looks up at its light, which glows, and sparkles fly.
  milestone: [
    { until: 0.3, perk: 4, tall: 0.04, look: [0, -0.85], wide: 1 },
    { until: 1.4, smile: 1, lid: 0, perk: 4, tall: 0.03, look: [0, -0.7] },
    { until: 1.7 },
  ],
  // Back on its feet after an error: it composes itself.
  // A calm bot draws a slow breath, its eye softened, lets it out, and smiles.
  composedCalm: [
    { until: 0.9, tall: 0.05, lid: 0.3 },
    { until: 1.9, duck: 3, lid: 0.2, smile: 0.3 },
    { until: 2.4, smile: 0.6, lid: 0 },
  ],
  composed: [
    { until: 0.55, shake: 6, lid: 0.3 },
    { until: 1.15, tall: 0.05, perk: 3, lid: 0, wide: 0.6 },
    { until: 1.7, smile: 0.7, lid: 0 },
  ],
  composedLively: [
    { until: 0.45, shake: 9, lid: 0.35, duck: 1 },
    { until: 0.55, duck: 3 },
    { until: 0.95, launch: 6, tall: 0.04, perk: 4, wide: 0.8, lid: 0 },
    { until: 1.45, smile: 0.8, lid: 0 },
  ],
  // The day's first open: it stretches and wakes up.
  dawnCalm: [
    { until: 1.4, tall: 0.09, lid: 0.7, mouth: 0.8, perk: 4 },
    { until: 2.2, duck: 2.5, lid: 0.3 },
    { until: 2.6, lid: 0 },
  ],
  dawn: [
    { until: 0.9, tall: 0.09, lid: 0.6, mouth: 0.6, perk: 4 },
    { until: 1.3, shake: 4, lid: 0.2 },
    { until: 1.6, lid: 0, wide: 0.6 },
  ],
  dawnLively: [
    { until: 0.6, tall: 0.09, lid: 0.5, mouth: 0.4, perk: 5 },
    { until: 0.7, duck: 3 },
    { until: 1.05, launch: 5, wide: 0.8, lid: 0 },
    { until: 1.4 },
  ],
  // A team: it nods to a teammate that finished, and hails one it often works with, its
  // antenna waved their way. Its eye stays on them.
  teamNod: [
    { until: 0.16, duck: 2.4, lean: 2, lid: 0.3, smile: 0.4 },
    { until: 0.5, lid: 0, smile: 0.4 },
  ],
  hail: [
    { until: 0.12, flick: 7, perk: 3, smile: 0.6 },
    { until: 0.26, flick: -3, perk: 3, smile: 0.6 },
    { until: 0.5, flick: 5, smile: 0.8 },
    { until: 0.85, smile: 0.6 },
  ],
  // Its work: a burst of keys as it writes, an impatient bounce as a command runs, a click
  // as it browses.
  keys: [
    { until: 0.06, duck: 1.5 },
    { until: 0.13 },
    { until: 0.19, duck: 1.5 },
    { until: 0.26 },
    { until: 0.32, duck: 1.5 },
    { until: 0.42 },
  ],
  tap: [{ until: 0.06, duck: 2 }, { until: 0.34, launch: 2.4 }, { until: 0.42 }],
  click: [{ until: 0.1, duck: 1.4, shift: 0.8 }, { until: 0.32 }],
} as const satisfies Record<string, ReadonlyArray<Beat>>;

type ActName = keyof typeof ACTS;

/**
 * What taps in a row get back: each tap within `ladderReset` seconds of the
 * one before is one step further, and the last step is a dizzy spell that
 * takes no taps until the bot has shaken it off. The first step is a hop or a
 * boing, never the same one twice running.
 */
export const tapLadder = [
  "hop",
  "giggle",
  "twirl",
  "blush",
  "dizzy",
] as const satisfies ReadonlyArray<ActName>;
/** How long a tap's answer shows under reduced motion, as the happy closed eye alone, in seconds. */
const RESTING_ANSWER = 0.7;

/** Whether `act` answers a tap. */
function answersTap(act: Act | null): boolean {
  "worklet";
  switch (act) {
    case "hop":
    case "boing":
    case "giggle":
    case "twirl":
    case "blush":
    case "dizzy":
    case "leap":
      return true;
    default:
      return false;
  }
}

/** How long without a tap brings the ladder back to its first step, in seconds. */
export const ladderReset = 2;
/** Until when a dizzy spell takes no taps, in seconds from its start: then it shakes it off. */
const DIZZY_FOR = 2.3;
/** How long a press must be held before it gathers itself to leap, and how long it takes to gather fully, in seconds. */
const GATHER = { after: 0.42, over: 0.9, leap: 0.35 } as const;

/** Good news: one of these, never the one before. */
const CHEERS = ["cheer", "cheerSpin", "hum"] as const satisfies ReadonlyArray<ActName>;
/** How a bot that waits on the operator calls, and how one with news shows it. */
const CALLS = ["call", "callLean", "callWave"] as const satisfies ReadonlyArray<ActName>;
const NEWS = ["wave", "hum", "callWave"] as const satisfies ReadonlyArray<ActName>;
/**
 * How long a bot that waits, or has news, leaves between one call and the
 * next, in seconds: `first` after the first, each `growth` times the one
 * before, up to `most`. Each gap is drawn a little short of that at random.
 */
export const callGaps = { first: 2.4, growth: 1.55, most: 20, jitter: 0.1 } as const;

const IDLE_ACTS = [
  "around",
  "stretch",
  "flick",
  "tilt",
  "bounce",
  "hum",
] as const satisfies ReadonlyArray<ActName>;
const DOZING_ACTS = [
  "yawn",
  "nodOff",
  "around",
  "stretch",
] as const satisfies ReadonlyArray<ActName>;

/** What an idle bot of each shape is fondest of, a little more often than anything else. */
export const avatarFavorites = {
  dome: ["around", "tilt", "peek"],
  ears: ["perkUp", "around", "flick"],
  drop: ["wobble", "tilt", "bounce"],
  horns: ["wink", "shuffle", "flick"],
  toes: ["tapDance", "bounce", "shuffle"],
  gem: ["preen", "stretch", "flick"],
  pear: ["peek", "tilt", "around"],
  bean: ["fidget", "bounce", "around"],
  ghost: ["drift", "around", "tilt"],
  block: ["stretch", "around", "flick"],
  hex: ["scan", "flick", "stretch"],
  loaf: ["yawn", "stretch", "around"],
} as const satisfies Record<AvatarShapeName, ReadonlyArray<ActName>>;
/** How often an idle bot picks among its favorites alone. */
const FONDNESS = 0.3;

/**
 * What an idle bot of a temperament does more often, beyond what every bot
 * does: a lively one bounces and dances, a calm one stretches and sways, a
 * curious one looks about, an incurious one keeps to itself, a warm one hums
 * and winks, a cool one flicks its antenna and scans.
 */
const TEMPER_ACTS = {
  energy: [["stretch", "tilt", "hum"], [], ["bounce", "tapDance", "shuffle", "flick"]],
  curiosity: [["stretch", "fidget"], [], ["around", "peek", "scan", "tilt"]],
  warmth: [["flick", "scan"], [], ["hum", "wink"]],
} as const satisfies {
  readonly [Axis in "energy" | "curiosity" | "warmth"]: readonly [
    ReadonlyArray<ActName>,
    ReadonlyArray<ActName>,
    ReadonlyArray<ActName>,
  ];
};
/** How often an idle bot picks among what its temperament does more often. */
const TEMPER_FONDNESS = 0.35;

/**
 * What a mood has an idle bot do, by its energy, calm or lively; a bot of
 * middling energy does either. Proud preens or bounces; relieved stretches
 * or shakes it off; content hums or winks; calm sways; sleepy dozes.
 */
const MOOD_ACTS = {
  proud: [
    ["preen", "stretch"],
    ["bounce", "tapDance"],
  ],
  relieved: [
    ["stretch", "tilt"],
    ["wobble", "fidget"],
  ],
  focused: [[], []],
  content: [
    ["hum", "tilt"],
    ["wink", "shuffle"],
  ],
  calm: [
    ["tilt", "around"],
    ["tilt", "around"],
  ],
  sleepy: [
    ["yawn", "nodOff"],
    ["yawn", "fidget"],
  ],
} as const satisfies Readonly<
  Record<AvatarMoodName, readonly [ReadonlyArray<ActName>, ReadonlyArray<ActName>]>
>;
/** How often, at a mood's full strength, an idle bot picks what the mood has it do. */
const MOOD_FONDNESS = 0.5;

/**
 * How a bot calms down after a long while left alone in idle: from `after`
 * seconds it slows, and by `full` it dozes, breathing slower and deeper,
 * its lids heavy and its antenna drooping, doing little and yawning. Anything
 * done to it wakes it.
 */
export const avatarCalm = { after: 45, full: 300 } as const;

/** The beats of `act`. */
function beatsOf(act: Act): ReadonlyArray<Beat> {
  "worklet";
  return typeof act === "string" ? ACTS[act] : act;
}

/** The beat of `act` at `seconds` from its start, and where it is among them; null once it is over. */
function beatAt(act: Act, seconds: number): { readonly beat: Beat; readonly index: number } | null {
  "worklet";
  const beats = beatsOf(act);
  for (let index = 0; index < beats.length; index++) {
    const beat = beats[index];
    if (beat !== undefined && seconds < beat.until) return { beat, index };
  }
  return null;
}

/** The parts of the face that ease toward their target. */
interface Eased {
  readonly lidTop: number;
  readonly lidBottom: number;
  readonly slant: number;
  readonly pupil: number;
  readonly glint: number;
  readonly shut: number;
  readonly curve: number;
  readonly roll: number;
  readonly laugh: number;
  readonly happy: number;
  readonly mouth: number;
  readonly eyeLift: number;
  readonly squash: number;
  readonly antennaAngle: number;
  readonly antennaLength: number;
  readonly lightScale: number;
  readonly smile: number;
  readonly dizzy: number;
  readonly blush: number;
  /** How much the pointer has the eye, 0 to 1. */
  readonly attention: number;
}

/** One avatar's moving state. Plain data: a renderer keeps it and replaces it each frame. */
export interface AvatarSim {
  readonly state: AvatarState;
  /** Its shape, for what it is fondest of doing (`avatarFavorites`); null for none. */
  readonly shape: AvatarShapeName | null;
  /** Seconds on the avatar's own clock, which starts at a seeded time. */
  readonly time: number;
  readonly random: number;
  readonly traits: AvatarTraits;
  readonly eased: Eased;
  /** The body's height: negative in the air, positive pressed into the ground. */
  readonly hop: SpringState;
  readonly air: boolean;
  /** Its squash, on its own spring: positive squashes, negative stretches. */
  readonly jelly: SpringState;
  /** Held down by a press, and since when. */
  readonly pressed: boolean;
  readonly pressedAt: number;
  /** The pose it is held in from outside, until it is let go (`poseAvatar`). */
  readonly pose: AvatarPose | null;
  /** How much larger the whole body is drawn, as a share: it swells as it takes a little one in. */
  readonly swell: SpringState;
  /** What the app says of the bot besides its state (`setAvatarBearing`), and its temperament as numbers. */
  readonly bearing: AvatarBearing;
  readonly temper: TemperTraits;
  /** The mood it shows: a new one takes its place once it has faded out. */
  readonly moodName: AvatarMoodName | null;
  /** How strongly it shows, 0 to 1, easing toward the bearing's. */
  readonly moodLevel: number;
  /** Which way a teammate it looks at is, as its eye sees it (`setAvatarGlance`); null for none. */
  readonly glance: { readonly x: number; readonly y: number } | null;
  /** When a burst of sparkles last flew off it for a milestone. */
  readonly sparkAt: number;
  /** How far round its working ring has turned, in degrees: it turns as fast as its work goes. */
  readonly ringTurn: number;
  /** The body's lean, and the antenna tip's lag behind the body. */
  readonly tilt: SpringState;
  readonly lagX: SpringState;
  readonly lagY: SpringState;
  /** Its turn about its middle, in degrees, and the turn it is spinning to. */
  readonly spin: SpringState;
  readonly spinTo: number;
  /** How far aside it has moved. */
  readonly shift: SpringState;
  /** Where the eye looks. */
  readonly gazeX: SpringState;
  readonly gazeY: SpringState;
  /** Where the pointer last was, as the avatar saw it, for an eye that lets it go slowly. */
  readonly pointerX: number;
  readonly pointerY: number;
  /** How lit the antenna's light is, 0 dark to 1, and when it last came on. */
  readonly lit: SpringState;
  readonly litAt: number;
  /** An entrance under way: the light stays dark until the body lands. */
  readonly entering: boolean;
  /** What it is doing, since when, to which side, and which of its beats last began. */
  readonly act: Act | null;
  readonly actAt: number;
  readonly actSide: number;
  readonly beat: number;
  /** The last two acts it picked by itself, so it picks neither again next. */
  readonly recent: readonly [ActName | null, ActName | null];
  /** The cheer it last gave, so the next one differs. */
  readonly lastCheer: ActName | null;
  /** Taps in a row up the ladder, when the last came, and whether the last first step was a boing. */
  readonly taps: number;
  readonly tappedAt: number;
  readonly boinged: boolean;
  /** How many times it has called since its state began: each call waits longer. */
  readonly calls: number;
  /** When anything last happened to it: left alone long enough, it calms (`avatarCalm`). */
  readonly quietSince: number;
  /** How far through its breath it is, in radians. */
  readonly breathPhase: number;
  /** Where the eye rests between glances, and the small flick it makes about it. */
  readonly restX: number;
  readonly restY: number;
  readonly flickX: number;
  readonly flickY: number;
  readonly blinkAt: number;
  readonly blinkFor: number;
  readonly nextBlink: number;
  readonly nextGlance: number;
  readonly nextFlick: number;
  readonly nextAct: number;
  /** Thinking: the side its eye has turned to. Working: where on its work its eye is, across and down, how many moves it has made, and when it moves on. */
  readonly side: number;
  readonly readX: number;
  readonly readY: number;
  readonly readLine: number;
  readonly readUp: boolean;
  readonly nextRead: number;
}

/** Whether `state` rests: a bot asleep neither shifts its weight, breathes nor answers. */
function asleep(state: AvatarState): boolean {
  "worklet";
  return state === "offline";
}

/** Whether `state` only half lives: a bot stuck on an error breathes shallowly, sighs and takes a tap with a shrug, but does not play. */
function stuck(state: AvatarState): boolean {
  "worklet";
  return state === "blocked";
}

/** Where the eye looks, the body bobs and the mouth opens in `state` at time `t`; `t` null for the still form. */
function motionAt(state: AvatarState, traits: AvatarTraits, t: number | null) {
  "worklet";
  const ph = traits.phase;
  switch (state) {
    case "thinking":
      return { x: 0.45, y: -0.55, bob: 0, mouth: 0 };
    case "working":
      return { x: 0.45, y: 0.3, bob: 0, mouth: 0 };
    case "waiting":
      return { x: 0, y: 0, bob: 0, mouth: 0 };
    case "unread":
      return { x: 0, y: -0.25, bob: 0, mouth: 0 };
    case "listening":
      // A slow nod, the eye a little to the side it turned to.
      return { x: 0.18, y: -0.08, bob: t === null ? 0 : Math.sin(t * 1.7 + ph) * 0.45, mouth: 0 };
    case "speaking": {
      const mouth =
        t === null ? 0.8 : 0.3 + 0.7 * Math.abs(Math.sin(t * 10.5 + ph) * Math.sin(t * 3.7));
      return { x: 0, y: 0.05, bob: -mouth * 1.1, mouth };
    }
    case "idle":
    case "blocked":
    case "offline":
      return { x: traits.gazeX, y: traits.gazeY, bob: 0, mouth: 0 };
  }
}

/** The antenna's lean in `state`: its pose, plus the bot's own lean while its eye is open or it smiles. */
function antennaAngle(state: AvatarState, traits: AvatarTraits): number {
  "worklet";
  const p = POSES[state];
  return p.antennaAngle + (p.shut !== null ? 0 : traits.lean);
}

/** The eased parts of the face once they have reached `state`'s pose. */
function settled(state: AvatarState, traits: AvatarTraits, mouth: number): Eased {
  "worklet";
  const p = POSES[state];
  return {
    lidTop: p.lidTop,
    lidBottom: p.lidBottom,
    slant: 0,
    pupil: p.pupil,
    glint: 0,
    shut: p.shut === null ? 0 : 1,
    curve: p.shut?.curve ?? 0,
    roll: p.shut?.roll ?? 0,
    laugh: 0,
    happy: 0,
    mouth,
    eyeLift: p.eyeLift,
    squash: p.squash,
    antennaAngle: antennaAngle(state, traits),
    antennaLength: p.antennaLength,
    lightScale: p.lightScale,
    smile: p.smile,
    dizzy: 0,
    blush: 0,
    attention: 0,
  };
}

/** How the body is placed and drawn, for `compose`. */
interface Placed {
  readonly hop: number;
  readonly bob: number;
  readonly tilt: number;
  readonly breath: number;
  readonly squash: number;
  readonly swell: number;
  readonly spin: number;
  readonly shift: number;
}

/** The face from its eased parts, its gaze and the body's motion. */
function compose(
  state: AvatarState,
  eased: Eased,
  gaze: { readonly x: number; readonly y: number },
  body: Placed,
  lag: { readonly x: number; readonly y: number },
  blink: number,
  light: { readonly scale: number; readonly glow: number },
  dizzyTurn: number,
  signals: Pick<AvatarFace, "ring" | "ping" | "pingOpacity" | "arcs" | "dots">,
): AvatarFace {
  "worklet";
  const p = POSES[state];
  return {
    lidTop: eased.lidTop,
    lidBottom: eased.lidBottom,
    slant: eased.slant,
    blink,
    pupil: eased.pupil,
    glint: eased.glint,
    gazeX: Math.min(1, Math.max(-1, gaze.x)),
    gazeY: Math.min(1, Math.max(-1, gaze.y)),
    shut: eased.shut,
    curve: eased.curve,
    roll: eased.roll,
    laugh: eased.laugh,
    happy: eased.happy,
    smile: eased.smile,
    eyeLift: eased.eyeLift,
    mouth: eased.mouth,
    antennaAngle: eased.antennaAngle,
    antennaLength: eased.antennaLength,
    lagX: lag.x,
    lagY: lag.y,
    lightScale: eased.lightScale * light.scale,
    light: p.light,
    glow: light.glow,
    hop: body.hop,
    bob: body.bob,
    tilt: body.tilt,
    breath: body.breath,
    squash: body.squash,
    swell: body.swell,
    spin: body.spin,
    shift: body.shift,
    dizzy: eased.dizzy,
    dizzyTurn,
    blush: eased.blush,
    sparkles: null,
    signal: p.signal,
    ...signals,
    asleep: state === "offline",
  };
}

/** One frame of each signal, as a still form draws it. */
const STILL_SIGNALS = {
  ring: 135,
  ping: 0.45,
  pingOpacity: 0.6,
  arcs: [1, 1],
  dots: [1, 1],
} as const;

/**
 * `state`'s still form: its pose held, the eye where the state looks, no
 * blink or breath, and its signal as one frame of it. What a still image
 * shows. A `stalled` turn shows it without the signal, which says the turn is
 * under way: the eye and the antenna still say thinking or working, and
 * nothing says it is getting on.
 */
export function stillFace(
  state: AvatarState,
  traits: AvatarTraits = plainTraits,
  stalled = false,
): AvatarFace {
  "worklet";
  const m = motionAt(state, traits, null);
  const face = compose(
    state,
    settled(state, traits, m.mouth),
    m,
    {
      hop: 0,
      bob: 0,
      tilt: POSES[state].tilt,
      breath: 0,
      squash: POSES[state].squash,
      swell: 0,
      spin: 0,
      shift: 0,
    },
    { x: 0, y: 0 },
    0,
    { scale: 1, glow: 0 },
    0,
    STILL_SIGNALS,
  );
  return stalled ? { ...face, signal: null } : face;
}

/** A new avatar in `state`, already in its pose, with `seed`'s manner and clock. */
export function createAvatar(seed: number, state: AvatarState): AvatarSim {
  let random = seed >>> 0 || 1;
  const next = () => {
    const [value, after] = seededDraw(random);
    random = after;
    return value;
  };
  const traits: AvatarTraits = {
    lean: (next() - 0.5) * 14,
    breath: 3.2 + next() * 1.8,
    gazeX: (next() - 0.5) * 0.9,
    gazeY: -0.1 - next() * 0.35,
    phase: next() * 6.28,
    noise: Math.floor(next() * 0x7fffffff),
  };
  const time = next() * 40;
  const m = motionAt(state, traits, time);
  return {
    state,
    shape: null,
    time,
    traits,
    eased: settled(state, traits, m.mouth),
    hop: REST,
    air: false,
    jelly: REST,
    pressed: false,
    pressedAt: 0,
    pose: null,
    swell: REST,
    bearing: plainBearing,
    temper: temperTraits(plainBearing.temperament),
    moodName: null,
    moodLevel: 0,
    glance: null,
    sparkAt: -9,
    ringTurn: 0,
    tilt: { x: POSES[state].tilt, v: 0 },
    lagX: REST,
    lagY: REST,
    spin: REST,
    spinTo: 0,
    shift: REST,
    gazeX: { x: m.x, v: 0 },
    gazeY: { x: m.y, v: 0 },
    pointerX: 0,
    pointerY: 0,
    lit: { x: 1, v: 0 },
    litAt: -9,
    entering: false,
    act: null,
    actAt: 0,
    actSide: 1,
    beat: -1,
    recent: [null, null],
    lastCheer: null,
    taps: 0,
    tappedAt: -9,
    boinged: true,
    calls: 0,
    quietSince: time,
    breathPhase: next() * 6.28,
    restX: traits.gazeX,
    restY: traits.gazeY,
    flickX: 0,
    flickY: 0,
    blinkAt: -9,
    blinkFor: 0.22,
    nextBlink: time + 1 + next() * 4,
    nextGlance: time + 2 + next() * 5,
    nextFlick: time + 0.5,
    nextAct: time + 2 + next() * 4,
    side: next() < 0.5 ? -1 : 1,
    readX: -0.6,
    readY: 0,
    readLine: 0,
    readUp: false,
    nextRead: time,
    random,
  };
}

/** `sim` with `shape`, which decides what it is fondest of doing when idle. */
export function setAvatarShape(sim: AvatarSim, shape: AvatarShapeName): AvatarSim {
  "worklet";
  return sim.shape === shape ? sim : { ...sim, shape };
}

/**
 * `sim` with `bearing`: its temperament, its mood, the kind of work it is on
 * and the hour. Nothing moves at once: its pose and its tempo ease over, and
 * a new mood shows once the one before has faded out.
 */
export function setAvatarBearing(sim: AvatarSim, bearing: AvatarBearing): AvatarSim {
  "worklet";
  const before = sim.bearing;
  if (before === bearing) return sim;
  const t = bearing.temperament;
  const sameTemper =
    before.temperament.energy === t.energy &&
    before.temperament.curiosity === t.curiosity &&
    before.temperament.warmth === t.warmth;
  // A new kind of work starts its eye on it afresh.
  const newWork =
    before.work !== bearing.work && sim.state === "working"
      ? { readX: -0.6, readY: 0, readLine: 0, readUp: false, nextRead: sim.time + 0.2 }
      : {};
  return { ...sim, ...newWork, bearing, temper: sameTemper ? sim.temper : temperTraits(t) };
}

/**
 * `sim` looking toward a teammate, `glance` the way to it as its eye sees it
 * (`glanceToward`), or at nothing in particular with null. Only an idle bot
 * looks: one at work keeps its eye on it.
 */
export function setAvatarGlance(
  sim: AvatarSim,
  glance: { readonly x: number; readonly y: number } | null,
): AvatarSim {
  "worklet";
  const same =
    glance === null
      ? sim.glance === null
      : sim.glance !== null && sim.glance.x === glance.x && sim.glance.y === glance.y;
  return same ? sim : { ...sim, glance };
}

/** Something that happens to an avatar, which it answers. */
export type AvatarPoke =
  /** A hop: it wants attention. */
  | "hop"
  /** The pointer comes over it. */
  | "hover"
  /** It is pressed, and held down until it is let go. */
  | "press"
  /** It is let go without a tap, as when the press slid off it. */
  | "release"
  /** It is let go where it was pressed: it answers, a step further up `tapLadder` each tap in a row, or leaps after a long press. */
  | "tap"
  /** It agrees: a message was sent to it. */
  | "nod"
  /** A key was typed in its name. */
  | "type"
  /** Its shape or color changed. */
  | "morph"
  /** Good news: it was made, or what it waited for came. */
  | "cheer"
  /** It is about to split into its little ones: it squashes down and wobbles. */
  | "brace"
  /** One of its little ones comes out: it springs up off it. */
  | "pop"
  /** One of its little ones is on its way home: it stretches up to meet it. */
  | "reach"
  /** One comes home having done its part: it gulps, swells and its light glows. */
  | "gulp"
  /** One comes home having failed: it takes it in, and looks down. */
  | "sulk"
  /** A routine's step comes to it: it stretches up to meet the light, which glows on its antenna. */
  | "catch"
  /** Its step of a routine ended: it smiles a moment. */
  | "smile"
  /** A big task the operator asked for is done: it stands tall, pleased (decision 0189). */
  | "done"
  /** Its first task is done: it looks itself over, surprised, then is pleased. */
  | "first"
  /** It reached a round count of tasks: its light glows and sparkles fly. */
  | "milestone"
  /** It is back on its feet after an error: it composes itself. */
  | "composed"
  /** The operator opened the app for the first time today: it stretches. */
  | "dawn"
  /** A teammate it looks at finished: it nods to them. */
  | "teamNod"
  /** A teammate it often works with is beside it: it waves its antenna their way. */
  | "hail"
  /** It comes in from above, into its place: an entrance. */
  | "arrive"
  /** The same from just above, as into a row of a list. */
  | "drop";

/**
 * `sim` with the pose a laugh has it in handed to its springs, for when
 * something cuts the laugh short, here or from outside (`poseAvatar`): the
 * laugh moves the body by itself (`giggleAt`), and without this its lean, its
 * rise and the antenna's whip would vanish in a frame. Whatever comes next
 * moves on from where it is.
 */
export function handOverLaugh(sim: AvatarSim): AvatarSim {
  "worklet";
  if (sim.act !== "giggle") return sim;
  const laugh = giggleAt(sim.time - sim.actAt);
  const side = sim.actSide;
  const rising = laugh.rise > 0;
  return {
    ...sim,
    hop: rising ? { x: Math.min(0, sim.hop.x) - laugh.rise, v: sim.hop.v } : sim.hop,
    air: sim.air || rising,
    tilt: { x: sim.tilt.x - laugh.lean * side, v: sim.tilt.v },
    jelly: { x: sim.jelly.x - laugh.stretch, v: sim.jelly.v },
    lagX: { x: sim.lagX.x + laugh.whip * side, v: sim.lagX.v },
    eased: { ...sim.eased, eyeLift: sim.eased.eyeLift - laugh.eyeLift },
  };
}

/** What `beat`, the act's `index`th, does as it begins: a launch, a spin, a push to the squash. */
function startBeat(sim: AvatarSim, beat: Beat | undefined, index: number): AvatarSim {
  "worklet";
  if (beat === undefined || index === sim.beat) return sim;
  return {
    ...sim,
    beat: index,
    ...(beat.launch === undefined
      ? {}
      : { hop: launch(sim.hop, sim.air, beat.launch * sim.temper.answer), air: true }),
    ...(beat.spin === undefined ? {} : { spinTo: sim.spinTo + 360 * beat.spin * sim.actSide }),
    ...(beat.kick === undefined ? {} : { jelly: { x: sim.jelly.x, v: sim.jelly.v + beat.kick } }),
  };
}

/** `sim` starting `act` now, in place of whatever it was doing. An act that opens with a launch or a spin starts it at once. */
function begin(sim: AvatarSim, act: Act, side = 1): AvatarSim {
  "worklet";
  const started: AvatarSim = {
    ...handOverLaugh(sim),
    act,
    actAt: sim.time,
    actSide: side,
    beat: -1,
  };
  return startBeat(started, beatsOf(act)[0], 0);
}

/**
 * `sim` playing `act`, beats given from outside, in place of any act it was
 * doing, as the drag has a bot it holds shake its head (`teamMotion`). A pose
 * it is held in (`poseAvatar`) shows again once the act is over. With a
 * `side` of -1 it plays mirrored: its looks, leans and flicks to the other side.
 */
export const playAvatar: (
  sim: AvatarSim,
  act: ReadonlyArray<AvatarBeat>,
  side?: number,
) => AvatarSim = begin;

/** Which of `acts` to do: any but the last two picked, by `chance`. */
function pickFresh(
  acts: ReadonlyArray<ActName>,
  recent: readonly [ActName | null, ActName | null],
  chance: number,
): ActName {
  "worklet";
  const fresh: Array<ActName> = [];
  for (const act of acts) if (act !== recent[0] && act !== recent[1]) fresh.push(act);
  const pool = fresh.length > 0 ? fresh : acts;
  return pool[Math.min(pool.length - 1, Math.floor(chance * pool.length))] ?? "around";
}

/** The gap after the `calls`th call, in seconds (`callGaps`), drawn a little short by `chance`. */
function callGap(calls: number, chance: number): number {
  "worklet";
  const { first, growth, most, jitter } = callGaps;
  return Math.min(most, first * growth ** Math.max(0, calls - 1)) * (1 - jitter * chance);
}

/** Whether `sim` is in a dizzy spell that takes no taps. */
function reeling(sim: AvatarSim): boolean {
  "worklet";
  return sim.act === "dizzy" && sim.time - sim.actAt < DIZZY_FOR;
}

function smooth(t: number): number {
  "worklet";
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
}

/**
 * How calm `sim` has grown, 0 to 1, from how long it has been left alone in
 * idle (`avatarCalm`), how late it is (`avatarNight`) and how sleepy it is:
 * the night alone never puts it fully to sleep.
 */
function calmOf(sim: AvatarSim): number {
  "worklet";
  if (sim.state !== "idle") return 0;
  const alone = smooth(
    (sim.time - sim.quietSince - avatarCalm.after) / (avatarCalm.full - avatarCalm.after),
  );
  const sleepy = sim.moodName === "sleepy" ? sim.moodLevel * 0.75 : 0;
  return Math.max(alone, sim.bearing.night * 0.85, sleepy);
}

/** Whether a mood shows in `state`: never while the bot needs the operator, is stuck or asleep. */
function moodShows(state: AvatarState): boolean {
  "worklet";
  return state !== "waiting" && state !== "blocked" && state !== "offline";
}

/**
 * The mood `sim` shows and how much of it, its warmth taken in; null for none.
 * A pose it is held in from outside (`poseAvatar`) is all its face shows until
 * it is let go.
 */
function moodOf(sim: AvatarSim): { readonly look: MoodLook; readonly amount: number } | null {
  "worklet";
  if (
    sim.moodName === null ||
    sim.moodLevel < 0.001 ||
    sim.pose !== null ||
    !moodShows(sim.state)
  ) {
    return null;
  }
  return { look: moodLooks[sim.moodName], amount: sim.moodLevel * sim.temper.express };
}

/** A mood's factor `factor` on a time, as much of it as `amount` shows. */
function moodFactor(factor: number, amount: number): number {
  "worklet";
  return 1 + (factor - 1) * Math.min(1, amount);
}

/** Of three ways to do something, the one for `sim`'s energy: calm, as most, lively. */
function tempered(sim: AvatarSim, calm: ActName, most: ActName, lively: ActName): ActName {
  "worklet";
  return sim.temper.energy === 0 ? calm : sim.temper.energy === 2 ? lively : most;
}

/** The side `sim`'s teammate is on, for an act played their way. */
function glanceSide(sim: AvatarSim): number {
  "worklet";
  return sim.glance !== null && sim.glance.x < 0 ? -1 : 1;
}

/** `sim` cheering, one of `CHEERS` other than the one it gave last, by `chance`. */
function cheer(sim: AvatarSim, chance: number): AvatarSim {
  "worklet";
  const act = pickFresh(CHEERS, [sim.lastCheer, null], chance);
  return {
    ...begin({ ...sim, lastCheer: act }, act, chance < 0.5 ? -1 : 1),
    litAt: sim.time + 0.05,
  };
}

/** How far a press held on `sim` has gathered it to leap, 0 to 1. */
function gathered(sim: AvatarSim): number {
  "worklet";
  return sim.pressed ? smooth((sim.time - sim.pressedAt - GATHER.after) / GATHER.over) : 0;
}

/** Whether `state` is a bot at rest: idle, or with something of its own unread. */
function atRest(state: AvatarState): boolean {
  "worklet";
  return state === "idle" || state === "unread";
}

/** `sim` after `poke`. */
export function pokeAvatar(sim: AvatarSim, poke: AvatarPoke): AvatarSim {
  "worklet";
  // Asleep, it does not play; an entrance is not interrupted before it lands.
  const enters = poke === "arrive" || poke === "drop";
  if (!enters && (asleep(sim.state) || (sim.entering && sim.air))) {
    return poke === "release" || poke === "tap" ? { ...sim, pressed: false } : sim;
  }
  const [chance, random] = seededDraw(sim.random);
  // Anything done to it wakes it; a bot that was dozing wakes with a start.
  const dozing = calmOf(sim) > 0.5;
  const woken: AvatarSim = { ...sim, quietSince: sim.time };
  switch (poke) {
    case "hop":
      return begin(woken, "call");
    case "hover":
      // Only a bot at rest notices: one already answering goes on with it, and one stuck does not look up.
      if (sim.act !== null || sim.pressed || stuck(sim.state)) return sim;
      return begin(woken, dozing ? "wake" : "perk");
    case "press":
      if (reeling(sim)) return sim;
      return { ...handOverLaugh(woken), pressed: true, pressedAt: sim.time, act: null };
    case "release":
      return { ...sim, pressed: false };
    case "tap": {
      // A press that began elsewhere and ends here is no tap.
      if (!sim.pressed) return sim;
      const letGo: AvatarSim = { ...woken, pressed: false, random };
      const side = chance < 0.5 ? -1 : 1;
      if (stuck(sim.state)) return begin(letGo, "meh", side);
      // Held long enough to gather itself: it leaps.
      if (gathered(sim) > GATHER.leap) return begin({ ...letGo, taps: 0 }, "leap", side);
      const taps = sim.time - sim.tappedAt > ladderReset ? 1 : sim.taps + 1;
      const step = Math.min(taps, tapLadder.length) - 1;
      const first = step === 0;
      const act: ActName = first ? (sim.boinged ? "hop" : "boing") : (tapLadder[step] ?? "hop");
      const dizzy = act === "dizzy";
      return begin(
        {
          ...letGo,
          taps: dizzy ? 0 : taps,
          tappedAt: sim.time,
          boinged: first ? act === "boing" : sim.boinged,
        },
        act,
        side,
      );
    }
    case "nod":
      return begin(woken, "nod");
    case "type":
      return begin(woken, "type");
    case "morph":
      return { ...begin(woken, "morph"), blinkAt: sim.time };
    case "cheer":
      return cheer({ ...woken, random }, chance);
    case "brace":
      return begin(woken, "brace");
    case "pop":
      // Its antenna whips to one side, then the other.
      return begin({ ...woken, random }, "pop", chance < 0.5 ? -1 : 1);
    case "reach":
      return begin(woken, "reach");
    case "gulp":
      // Its eye shuts as it swallows, and its light glows once.
      return { ...begin(woken, "gulp"), blinkAt: sim.time, litAt: sim.time + 0.05 };
    case "sulk":
      return { ...begin(woken, "sulk"), blinkAt: sim.time };
    case "catch":
      return { ...begin(woken, "reach"), litAt: sim.time + 0.24 };
    case "smile":
      return begin(woken, "smile");
    case "done":
      return {
        ...begin(woken, tempered(sim, "doneCalm", "done", "doneLively")),
        litAt: sim.time + 0.3,
      };
    case "first":
      return begin(woken, tempered(sim, "firstCalm", "first", "firstLively"));
    case "milestone":
      return { ...begin(woken, "milestone"), litAt: sim.time + 0.2, sparkAt: sim.time + 0.3 };
    case "composed":
      return begin(woken, tempered(sim, "composedCalm", "composed", "composedLively"));
    case "dawn":
      // Only at rest: it never covers work or what waits on the operator.
      if (!atRest(sim.state)) return sim;
      return begin(woken, tempered(sim, "dawnCalm", "dawn", "dawnLively"));
    case "teamNod":
      return begin(woken, "teamNod", glanceSide(sim));
    case "hail":
      if (!atRest(sim.state)) return sim;
      return begin(woken, "hail", glanceSide(sim));
    case "arrive":
    case "drop":
      return {
        ...woken,
        hop: { x: poke === "drop" ? -ROW_DROP : -DROP, v: 0 },
        air: true,
        pressed: false,
        entering: true,
        lit: REST,
        lagX: REST,
        lagY: REST,
        act: "fall",
        actAt: sim.time,
        actSide: 1,
        beat: 0,
        blinkAt: -9,
        nextBlink: sim.time + 2.2,
        nextAct: sim.time + 6,
      };
  }
}

/**
 * `sim` turned to `state`. The pose eases over on the next frames; the turn
 * itself moves the body once, in the state's own way: thinking tips its head,
 * working ducks to it, waiting calls, news is a cheer, listening perks up,
 * blocked slumps, speaking smiles, and a bot back to idle from anything but
 * news blinks.
 */
export function setAvatarState(sim: AvatarSim, state: AvatarState): AvatarSim {
  "worklet";
  if (state === sim.state) return sim;
  const [chance, random] = seededDraw(sim.random);
  const turned: AvatarSim = {
    ...sim,
    state,
    pressed: false,
    calls: 0,
    quietSince: sim.time,
    nextAct: sim.time + 1.2 + chance * 2,
    random,
  };
  // An entrance plays out whatever the state turns to meanwhile.
  if (sim.entering) return turned;
  switch (state) {
    case "thinking":
      return begin(turned, "tip");
    case "working":
      return begin(
        { ...turned, readX: -0.6, readY: 0, readLine: 0, readUp: false, nextRead: sim.time + 0.3 },
        "duck",
      );
    case "waiting":
      return { ...begin(turned, "call"), calls: 1, nextAct: sim.time + callGap(1, chance) };
    case "unread":
      return { ...cheer(turned, chance), calls: 1, nextAct: sim.time + callGap(1, chance) };
    case "blocked":
      return { ...begin(turned, "slump"), nextAct: sim.time + 4 + chance * 4 };
    case "listening":
      return begin(turned, "perk");
    case "speaking":
      return begin(turned, "smile");
    case "idle":
      return sim.state === "unread"
        ? turned
        : { ...handOverLaugh(turned), act: null, blinkAt: sim.time };
    case "offline":
      return { ...handOverLaugh(turned), act: null };
  }
}

/**
 * The pointer as one avatar sees it: which way it is, each axis -1 to 1; how
 * much it has the avatar's eye, 0 to 1; and how close it is, 0 to 1.
 */
export interface AvatarNear {
  readonly x: number;
  readonly y: number;
  readonly attention: number;
  readonly closeness: number;
}

/**
 * How close the pointer must be for an avatar to look at it, in the avatar's
 * own widths from its centre: all of its attention within `full`, none past
 * `none`, easing between the two; the eye turns fully toward a pointer `turn`
 * away or more, and looks straight out at one right over it; within `close`
 * its pupil widens. An avatar narrower than `least` px counts as that wide, so
 * the small ones in a list are not blind.
 */
export const avatarNearness = { full: 2, none: 3, turn: 0.8, close: 0.9, least: 36 } as const;

/**
 * The pointer `dx`, `dy` px from the centre of an avatar `size` px wide, as
 * the avatar sees it; null when it is too far for the avatar to notice.
 */
export function pointerNear(dx: number, dy: number, size: number): AvatarNear | null {
  "worklet";
  const { full, none, turn, close, least } = avatarNearness;
  const length = Math.hypot(dx, dy);
  const widths = length / Math.max(size, least);
  if (widths >= none) return null;
  const reach = Math.min(1, widths / turn) / (length || 1);
  return {
    x: dx * reach,
    y: dy * reach,
    attention: 1 - smooth((widths - full) / (none - full)),
    closeness: 1 - smooth(widths / close),
  };
}

/** The pointer leads the eye only in states where the bot looks out at the operator. */
function followsPointer(state: AvatarState): boolean {
  "worklet";
  return state === "idle" || state === "waiting" || state === "unread" || state === "speaking";
}

/** A blink `length` seconds long, 0 open to 1 shut, `seconds` after it began: shut fast, open slower. */
function blinkAt(seconds: number, length: number): number {
  "worklet";
  if (seconds <= 0 || seconds >= length) return 0;
  const shut = length * 0.32;
  const hold = length * 0.09;
  if (seconds < shut) return smooth(seconds / shut);
  if (seconds < shut + hold) return 1;
  return 1 - smooth((seconds - shut - hold) / (length - shut - hold));
}

/** The halo about the light, 0 to 1, `seconds` after it came on: up at once, away slowly. */
function glowAt(seconds: number): number {
  "worklet";
  if (seconds <= 0 || seconds >= 0.9) return 0;
  if (seconds < 0.09) return seconds / 0.09;
  const fade = 1 - (seconds - 0.09) / 0.81;
  return fade * fade;
}

/**
 * The blinks and the breath, the part of an avatar's life that goes on even
 * under reduced motion: `sim` after `dt` seconds of them, its pace slowed by
 * `slow`, a share. Blinks come at irregular times, one in six a double, and
 * slow and heavy once it dozes.
 */
function breathe(sim: AvatarSim, dt: number, slow: number): AvatarSim {
  "worklet";
  let random = sim.random;
  const next = () => {
    const [value, after] = seededDraw(random);
    random = after;
    return value;
  };
  const T = sim.time + dt;
  const calm = calmOf(sim);
  const temper = sim.temper;
  const mood = moodOf(sim);
  const amount = mood?.amount ?? 0;
  let { blinkAt: blinkedAt, blinkFor, nextBlink } = sim;
  if (T > nextBlink) {
    blinkedAt = T;
    blinkFor = (calm > 0.6 ? 0.42 : 0.2 + next() * 0.06) * temper.blink;
    // An exponential wait, cut short of its longest, so blinks bunch and spread as an eye's do.
    const gap = temper.blinks * moodFactor(mood?.look.blinks ?? 1, amount);
    nextBlink =
      T + (next() < 0.16 ? 0.3 : 1.2 + -Math.log(1 - next() * 0.98) * 3.1 * (1 + calm) * gap);
  }
  const pace = 1 + 0.22 * avatarNoise(T * 0.17, sim.traits.noise + 23);
  const slower = temper.breath * moodFactor(mood?.look.breath ?? 1, amount);
  const rate = pace / (sim.traits.breath * slower * (1 + 0.55 * calm) * (1 + slow));
  return {
    ...sim,
    time: T,
    random,
    blinkAt: blinkedAt,
    blinkFor,
    nextBlink,
    breathPhase: (sim.breathPhase + dt * 2 * Math.PI * rate) % (2 * Math.PI * 64),
  };
}

/** How deep `sim` breathes now, as a share of its height. */
function breathOf(sim: AvatarSim): number {
  "worklet";
  if (asleep(sim.state)) return 0;
  const calm = calmOf(sim);
  const mood = moodOf(sim);
  const deeper = sim.temper.depth * moodFactor(mood?.look.depth ?? 1, mood?.amount ?? 0);
  const depth =
    0.015 *
    (0.85 + 0.3 * avatarNoise(sim.time * 0.11, sim.traits.noise + 29)) *
    (1 + 0.35 * calm) *
    deeper;
  const p = sim.breathPhase;
  // In quicker than out, so it reads as a breath and not a wobble.
  const shape = Math.sin(p) + 0.22 * Math.sin(2 * p + 0.8);
  return (stuck(sim.state) ? 0.35 : 1) * depth * shape;
}

/** Where a working bot's eye is on its work, across and down, how many moves it has made, and when it moves on. */
interface Reading {
  readonly readX: number;
  readonly readY: number;
  readonly readLine: number;
  readonly readUp: boolean;
  readonly nextRead: number;
}

/** What a working bot's body does as its eye moves on: a small push to its squash, or an act. */
type WorkMove = Reading & { readonly bump: number; readonly act: "keys" | "tap" | "click" | null };

/**
 * A working bot's eye on its work (`workLooks`), moved on at `T` by `next`'s
 * draws. Each kind has a rhythm of its own, which tells it from the others
 * within a couple of seconds:
 *
 * - reading: short jumps along a line, left to right, then one quick sweep
 *   back to the start of the next line down, a page of four lines at a time;
 * - writing: small, quick ticks along a line low down, a burst of keys, then a
 *   glance up at what it wrote;
 * - browsing: a look across a screen and a pause on what is there, slowly,
 *   scrolling down at the end of a row, now and then a click;
 * - running: the eye held still on the command, the body keeping a steady
 *   pulse, now and then a tap;
 * - searching: quick, wide darts from one far spot to another;
 * - work of another kind: the eye wanders a little about its work, and now
 *   and then looks up.
 */
function workStep(work: AvatarWork | null, r: Reading, T: number, next: () => number): WorkMove {
  "worklet";
  if (T <= r.nextRead) return { ...r, bump: 0, act: null };
  switch (work) {
    case "reading": {
      if (r.readX < 0.45) {
        return {
          ...r,
          readX: r.readX + 0.3,
          nextRead: T + 0.22 + next() * 0.08,
          bump: 0,
          act: null,
        };
      }
      const line = (r.readLine + 1) % 4;
      return { ...r, readX: -0.6, readLine: line, nextRead: T + 0.3, bump: 0, act: null };
    }
    case "writing": {
      if (r.readUp) {
        return { ...r, readX: -0.45, readUp: false, nextRead: T + 0.25, bump: 0, act: null };
      }
      const tick = r.readLine + 1;
      if (tick > 6) {
        return {
          ...r,
          readLine: 0,
          readUp: true,
          nextRead: T + 0.7 + next() * 0.3,
          bump: 0,
          act: null,
        };
      }
      return {
        ...r,
        readX: r.readX + 0.11,
        readLine: tick,
        nextRead: T + 0.12 + next() * 0.05,
        bump: 0,
        act: tick === 1 ? "keys" : null,
      };
    }
    case "browsing": {
      const atEnd = r.readX >= 0.45;
      const down = atEnd ? (r.readY >= 0.2 ? -0.25 : r.readY + 0.22) : r.readY;
      return {
        ...r,
        readX: atEnd ? -0.5 : r.readX + 0.5,
        readY: down,
        nextRead: T + 0.95 + next() * 0.5,
        bump: 0,
        act: !atEnd && next() < 0.25 ? "click" : null,
      };
    }
    case "running": {
      const beat = r.readLine + 1;
      return {
        ...r,
        readLine: beat,
        nextRead: T + 0.8,
        bump: 0.32,
        act: beat % 5 === 0 ? "tap" : null,
      };
    }
    case "searching": {
      const side = r.readX > 0 ? -1 : 1;
      return {
        ...r,
        readX: side * (0.55 + next() * 0.4),
        readY: -0.45 + next() * 0.8,
        nextRead: T + 0.3 + next() * 0.25,
        bump: 0,
        act: null,
      };
    }
    case null: {
      const up = !r.readUp && next() < 0.25;
      return {
        ...r,
        readUp: up,
        nextRead: T + (up ? 0.7 : 1.4 + next() * 1.2),
        bump: 0,
        act: null,
      };
    }
  }
}

/**
 * Where a working bot's eye looks on its work at `T`, how far it leans with
 * it, and how far its antenna swivels the other way (`workStep`).
 */
function workLook(
  work: AvatarWork | null,
  r: Reading,
  T: number,
  seed: number,
): { readonly x: number; readonly y: number; readonly lean: number; readonly swivel: number } {
  "worklet";
  switch (work) {
    case "reading":
      return { x: r.readX, y: 0.3 + r.readLine * 0.13, lean: 1.2 * r.readX, swivel: 0 };
    case "writing":
      return r.readUp
        ? { x: 0.15, y: -0.3, lean: -1, swivel: 0 }
        : { x: r.readX, y: 0.78, lean: 0.8 * r.readX, swivel: 0 };
    case "browsing":
      return { x: r.readX, y: r.readY, lean: 0, swivel: 0 };
    case "running":
      return { x: 0.03 * avatarNoise(T * 0.5, seed + 37), y: 0.05, lean: 0, swivel: 0 };
    case "searching":
      return { x: r.readX, y: r.readY, lean: 3 * r.readX, swivel: -10 * r.readX };
    case null:
      return r.readUp
        ? { x: 0.1, y: -0.35, lean: 0, swivel: 0 }
        : {
            x: 0.28 * avatarNoise(T * 0.35, seed + 47),
            y: 0.3 + 0.12 * avatarNoise(T * 0.3, seed + 53),
            lean: 0,
            swivel: 0,
          };
  }
}

/** What `temper` has an idle bot do more often (`TEMPER_ACTS`). */
function temperActs(temper: TemperTraits): ReadonlyArray<ActName> {
  "worklet";
  return [
    ...TEMPER_ACTS.energy[temper.energy],
    ...TEMPER_ACTS.curiosity[temper.curiosity],
    ...TEMPER_ACTS.warmth[temper.warmth],
  ];
}

/**
 * What an idle `sim` picks its next act from, by `fond` and `moody`, draws
 * from 0 to 1: dozing, what dozes; else, as often as its mood shows, what the
 * mood has it do; else, now and then, what its shape is fondest of or what
 * its temperament does more often; else what every bot does.
 */
function idlePool(
  sim: AvatarSim,
  calm: number,
  amount: number,
  fond: number,
  moody: number,
): ReadonlyArray<ActName> {
  "worklet";
  if (calm > 0.6) return DOZING_ACTS;
  if (sim.moodName !== null && moody < MOOD_FONDNESS * Math.min(1, amount)) {
    const [calmActs, livelyActs] = MOOD_ACTS[sim.moodName];
    const energy = sim.temper.energy;
    const acts =
      energy === 0 ? calmActs : energy === 2 ? livelyActs : fond < 0.5 ? calmActs : livelyActs;
    if (acts.length > 0) return acts;
  }
  const favorites = sim.shape === null ? null : avatarFavorites[sim.shape];
  if (favorites !== null && fond < FONDNESS) return favorites;
  const flavour = temperActs(sim.temper);
  if (flavour.length > 0 && fond < FONDNESS + TEMPER_FONDNESS) return flavour;
  return IDLE_ACTS;
}

/**
 * How much life an avatar is given on a frame. `full`: everything. `quiet`:
 * an avatar at list size the pointer is not near, which breathes, blinks,
 * glances and shows its state, but does nothing more by itself.
 */
export type AvatarLife = "full" | "quiet";

/**
 * Whether `sim` is in the middle of something: an entrance, an act, a press,
 * or a body still off the ground, spinning or jiggling. A renderer that
 * otherwise draws an avatar still keeps stepping it until this ends.
 */
export function avatarBusy(sim: AvatarSim): boolean {
  "worklet";
  return (
    sim.entering ||
    sim.air ||
    sim.pressed ||
    sim.pose !== null ||
    sim.act !== null ||
    sim.time - sim.litAt < 1 ||
    Math.abs(sim.swell.x) > 0.002 ||
    Math.abs(sim.hop.x) > 0.05 ||
    Math.abs(sim.hop.v) > 2 ||
    Math.abs(sim.jelly.v) > 0.05 ||
    Math.abs(sim.spin.x) > 0.5 ||
    Math.abs(sim.shift.x) > 0.1
  );
}

/**
 * The life an avatar is given: one at list size, `small`, lives quietly
 * unless the pointer is `near` it or it is in the middle of something; any
 * other, fully. A roster of small bots so breathes and blinks, and only the
 * one under the pointer, or the one asked something, does more.
 */
export function avatarLife(sim: AvatarSim, small: boolean, near: AvatarNear | null): AvatarLife {
  "worklet";
  return small && near === null && !avatarBusy(sim) ? "quiet" : "full";
}

/**
 * `sim` after `dt` seconds: blinks, glances and idle acts on its seeded
 * timers, the act under way, the pose eased toward, and every spring moved.
 * `near`, when given, is the pointer close by (`pointerNear`): it leads the
 * eye in states that look at the operator, and the body leans a little its way.
 */
export function stepAvatar(
  sim: AvatarSim,
  dt: number,
  near: AvatarNear | null,
  life: AvatarLife = "full",
): AvatarSim {
  "worklet";
  const breathed = breathe(sim, dt, 0);
  let random = breathed.random;
  const next = () => {
    const [value, after] = seededDraw(random);
    random = after;
    return value;
  };
  const start = sim.time;
  const T = breathed.time;
  const state = sim.state;
  const p = POSES[state];
  const traits = sim.traits;
  const sleeping = asleep(state);
  const calm = calmOf(sim);
  const temper = sim.temper;
  const mood = moodOf(sim);
  const amount = mood?.amount ?? 0;
  // Held in a pose from outside, it shows the pose and not its work, until it is let go.
  const atWork = state === "working" && sim.pose === null;
  const work = atWork ? sim.bearing.work : null;
  const workPose = work === null ? null : workLooks[work];
  let { blinkAt: blinkedAt } = breathed;
  let { nextGlance, nextFlick, nextAct, restX, restY, flickX, flickY } = sim;
  let { side, readX, readY, readLine, readUp, nextRead, recent, calls, quietSince } = sim;
  let current: AvatarSim = breathed;

  // The pointer close by, in a state that looks out at it, has its eye; once it has the
  // eye fully, the bot counts as attended to and does not doze.
  const attending = near !== null && followsPointer(state) ? near : null;
  if (attending !== null && attending.attention > 0.5) quietSince = T;

  // Where the eye goes by itself, state by state.
  if (state === "idle") {
    if (T > nextGlance) {
      const before = restX;
      if (next() < 0.35) {
        restX = traits.gazeX;
        restY = traits.gazeY;
      } else {
        restX = (next() - 0.5) * 1.5 * temper.range;
        restY = (next() - 0.6) * 0.9 * temper.range;
      }
      // A big glance takes a blink with it, often, as an eye's does.
      if (Math.abs(restX - before) > 0.6 && next() < 0.4) {
        blinkedAt = T;
        current = { ...current, blinkFor: 0.2 };
      }
      nextGlance = T + (1.4 + next() * 4.6) * (1 + 1.5 * calm) * temper.glances;
    }
  } else if (state === "thinking") {
    // It looks up to one side, then the other, now and then.
    if (T > nextGlance) {
      side = -side;
      nextGlance = T + 1.8 + next() * 3.4;
      if (next() < 0.4) {
        blinkedAt = T;
        current = { ...current, blinkFor: 0.22 };
      }
    }
  }
  // At work, its eye goes over the work the way the work goes (`workStep`).
  let workAct: WorkMove["act"] = null;
  if (atWork) {
    const moved = workStep(work, { readX, readY, readLine, readUp, nextRead }, T, next);
    ({ readX, readY, readLine, readUp, nextRead } = moved);
    workAct = moved.act;
    if (moved.bump > 0) {
      current = { ...current, jelly: { x: current.jelly.x, v: current.jelly.v + moved.bump } };
    }
  }
  // Small flicks about where it looks, so an eye held on something is never frozen.
  if (T > nextFlick) {
    flickX = (next() - 0.5) * 0.08;
    flickY = (next() - 0.5) * 0.06;
    nextFlick = T + 0.45 + next() * 1.1;
  }

  // The act under way, beat by beat: a beat that ends inside the step ends there, not at the frame.
  let hop = current.hop;
  let air = current.air;
  let tilt = sim.tilt;
  let jelly = current.jelly;
  let landed = 0;
  let { act, actAt, actSide, entering, litAt } = sim;
  let beat: Beat | AvatarPose | null = null;
  let at = start;
  const m = motionAt(state, traits, T);
  const drift = sleeping
    ? 0
    : (stuck(state) ? 0.3 : 1) *
      (1 - 0.6 * calm) *
      temper.drift *
      (1.6 * avatarNoise(T * 0.23, traits.noise + 11) +
        0.7 * avatarNoise(T * 0.61, traits.noise + 17));
  const attention = sim.eased.attention;
  const onWork = atWork
    ? workLook(work, { readX, readY, readLine, readUp, nextRead }, T, traits.noise)
    : null;
  const pondering = state === "thinking" ? -2.5 * side : 0;
  const gather = gathered(current);
  // It leans a little toward a teammate it looks at, and toward the pointer, as warm as it is.
  const leaning =
    ((state === "idle" ? (sim.glance?.x ?? 0) * 2.2 : 0) + (attending?.x ?? 0) * 3.5 * attention) *
    temper.lean;
  const leanBase =
    (workPose?.tilt ?? p.tilt) +
    drift +
    (onWork?.lean ?? 0) +
    pondering +
    leaning +
    (mood?.look.lean ?? 0) * amount;
  for (let pass = 0; pass < 8 && at < T - 1e-6; pass++) {
    const now = act === null ? null : beatAt(act, at - actAt);
    if (now === null) act = null;
    // Between acts, a pose it is held in shows as a beat that lasts.
    beat = now?.beat ?? current.pose;
    const until = now === null ? T : Math.min(T, actAt + now.beat.until);
    const seconds = until - at;
    const held = current.pressed ? 6 + 9 * gather : (beat?.duck ?? 0);
    const moved = moveBody(hop, air, held, seconds);
    hop = { x: moved.x, v: moved.v };
    air = moved.air;
    landed = Math.max(landed, moved.landed);
    const shaking =
      (beat?.shake ?? 0) * Math.sin(until * 42) + (beat?.sway ?? 0) * Math.sin(until * 5.2);
    const trembling = current.pressed ? Math.sin(until * 47) * 2.2 * gather : 0;
    tilt = springStep(
      tilt,
      leanBase + (beat?.lean ?? 0) * actSide * temper.answer + shaking + trembling,
      springs.soft.frequency,
      springs.soft.damping,
      seconds,
    );
    at = until;
    // The next beat begins: it may throw the body up, spin it or push its squash.
    const following = act === null || at >= T - 1e-6 ? null : beatAt(act, at - actAt + 1e-6);
    if (following !== null && following.index !== current.beat) {
      current = startBeat(
        { ...current, hop, air, jelly, actSide },
        following.beat,
        following.index,
      );
      hop = current.hop;
      air = current.air;
      jelly = current.jelly;
    }
  }
  if (act !== null && beatAt(act, T - actAt) === null) {
    act = null;
    beat = null;
  }

  // An entrance ends as the body lands: the light comes on, and the bot looks up, pleased.
  if (entering && landed > 0) {
    entering = false;
    litAt = T + 0.06;
    act = "greet";
    actAt = T;
    actSide = 1;
    beat = ACTS.greet[0];
    blinkedAt = T + 0.5;
    current = { ...current, beat: 0 };
  }

  // What it does by itself, on its seeded timers, and what its work moves it to.
  if (
    (T > nextAct || workAct !== null) &&
    act === null &&
    current.pose === null &&
    !current.pressed &&
    !air &&
    !entering
  ) {
    let chosen: ActName | null = null;
    if (workAct !== null) {
      chosen = life === "full" ? workAct : null;
    } else if (state === "waiting" || state === "unread") {
      // Of three calls, never the last: never the last two would make them a fixed round.
      chosen = pickFresh(state === "waiting" ? CALLS : NEWS, [recent[0], null], next());
      calls += 1;
      nextAct = T + callGap(calls, next());
    } else if (stuck(state)) {
      chosen = "sigh";
      nextAct = T + 6 + next() * 7;
    } else if (state === "idle" && life === "full") {
      chosen = pickFresh(idlePool(sim, calm, amount, next(), next()), recent, next());
      nextAct =
        T +
        (4 + next() * 9) *
          (1 + 2.2 * calm) *
          temper.acts *
          moodFactor(mood?.look.acts ?? 1, amount);
    } else nextAct = T + 2 + next() * 2;
    if (chosen !== null) {
      recent = [chosen, recent[0]];
      act = chosen;
      actAt = T;
      actSide = next() < 0.5 ? -1 : 1;
      current = startBeat(
        { ...current, hop, air, jelly, act, actAt, actSide, beat: -1 },
        ACTS[chosen][0],
        0,
      );
      hop = current.hop;
      air = current.air;
      jelly = current.jelly;
      beat = ACTS[chosen][0];
    }
  }

  // The eye: the act's look, else the pointer as far as it has the eye, else where the state looks.
  let lookX = m.x;
  let lookY = m.y;
  if (state === "idle") {
    // A teammate it looks at holds its eye in place of where it would rest it.
    lookX = sim.glance?.x ?? restX;
    lookY = (sim.glance?.y ?? restY) + calm * 0.25;
  } else if (state === "thinking") {
    lookX = 0.38 * side + 0.15 * avatarNoise(T * 0.6, traits.noise + 3);
    lookY = -0.6 + 0.14 * avatarNoise(T * 0.45, traits.noise + 5);
  } else if (onWork !== null) {
    lookX = onWork.x;
    lookY = onWork.y;
  }
  if (!sleeping && !stuck(state)) {
    lookX += flickX;
    lookY += flickY;
  }
  const pointerX = attending?.x ?? sim.pointerX;
  const pointerY = attending?.y ?? sim.pointerY;
  const follows = followsPointer(state);
  if (follows) {
    lookX += (pointerX - lookX) * attention;
    lookY += (pointerY - lookY) * attention;
  }
  const look = beat?.look;
  if (look !== undefined) {
    lookX = look[0] * actSide;
    lookY = look[1];
  }
  // A thinking eye and one looking over a page it browses glide; any other darts.
  const gaze =
    state === "thinking" || (onWork !== null && work === "browsing") ? springs.slide : GLANCE;
  const gazeX = springStep(sim.gazeX, lookX, gaze.frequency, gaze.damping, dt);
  const gazeY = springStep(sim.gazeY, lookY, gaze.frequency, gaze.damping, dt);

  // A spin, and a shift aside. Once a spin is over and still, its whole turns are let go.
  let spin = springStep(sim.spin, current.spinTo, 2.3, 0.78, dt);
  let spinTo = current.spinTo;
  if (act === null && spinTo !== 0 && Math.abs(spin.x - spinTo) < 1.5 && Math.abs(spin.v) < 30) {
    const turns = Math.round(spinTo / 360) * 360;
    spin = { x: spin.x - turns, v: spin.v };
    spinTo -= turns;
  }
  const shift = springStep(
    sim.shift,
    (beat?.shift ?? 0) * actSide,
    springs.soft.frequency,
    springs.soft.damping,
    dt,
  );

  // Its squash and stretch: stretched the way it travels in the air, squashed as deep as it is
  // pressed on the ground, and pushed by a landing as hard as it came down.
  const squashTo = air ? -Math.min(0.15, Math.abs(hop.v) * 0.00042) : Math.max(0, hop.x) * 0.018;
  jelly = springStep(
    { x: jelly.x, v: jelly.v + landed * JELLY.landing },
    squashTo,
    JELLY.frequency,
    JELLY.damping,
    dt,
  );

  // The antenna's tip trails the body: behind a lean, a spin or a shift, below a rise, above a fall.
  const { frequency: pop, damping: popDamping } = springs.pop;
  // A running command keeps its antenna humming.
  const hum = work === "running" && life === "full" ? 0.45 * Math.sin(T * 57) : 0;
  const trailX =
    Math.min(9, Math.max(-9, -tilt.v * 0.06 - spin.v * 0.012 - shift.v * 0.3)) +
    (beat?.flick ?? 0) * actSide * temper.answer +
    hum;
  const trailY = Math.min(8, Math.max(-9, -hop.v * 0.02));
  const lagX = springStep(sim.lagX, trailX, pop, popDamping, dt);
  const lagY = springStep(sim.lagY, trailY, pop, popDamping, dt);
  const lit = springStep(sim.lit, entering ? 0 : 1, pop, popDamping, dt);
  const swell = springStep(sim.swell, beat?.swell ?? 0, pop, popDamping, dt);

  const settledPose = settled(state, traits, m.mouth);
  const target: Eased =
    workPose === null
      ? settledPose
      : {
          ...settledPose,
          lidTop: workPose.lid,
          lidBottom: workPose.lidBottom,
          pupil: workPose.pupil,
          antennaAngle: workPose.antenna + traits.lean,
          antennaLength: workPose.length,
        };
  // A mood's look, as much of it as shows; and how it stands, by its energy.
  const moodLook = mood?.look;
  const stance = moodShows(state) ? temper.stance : 0;
  const k = 1 - Math.exp(-dt * 13);
  const ks = 1 - Math.exp(-dt * 7);
  const kc = 1 - Math.exp(-dt * 16);
  const km = 1 - Math.exp(-dt * 26);
  const e = sim.eased;
  const toward = (from: number, to: number, rate: number) => from + (to - from) * rate;
  const happy = beat?.happy ?? 0;
  const closing = p.shut !== null || happy > 0.5;
  const closeness = attending === null ? 0 : attending.closeness * attention;
  const pressing = current.pressed ? 0.15 + 0.45 * gather : 0;
  const drowsy = state === "idle" ? calm : 0;
  const eased: Eased = {
    lidTop: toward(
      e.lidTop,
      Math.max(beat?.lid ?? target.lidTop + drowsy * 0.3 + (moodLook?.lid ?? 0) * amount, pressing),
      k,
    ),
    lidBottom: toward(
      e.lidBottom,
      Math.max(
        beat?.lidBottom ?? target.lidBottom + (moodLook?.lidBottom ?? 0) * amount,
        pressing * 0.8,
      ),
      k,
    ),
    slant: toward(e.slant, beat?.lid === undefined ? (moodLook?.slant ?? 0) * amount : 0, ks),
    pupil: toward(
      e.pupil,
      target.pupil +
        (beat?.wide ?? 0) +
        closeness * 1.3 -
        drowsy * 0.5 +
        (moodShows(state) ? temper.pupil : 0) +
        (moodLook?.pupil ?? 0) * amount,
      k,
    ),
    glint: toward(e.glint, (moodLook?.glint ?? 0) * amount, ks),
    shut: toward(e.shut, Math.max(target.shut, happy), kc),
    // A shut eye keeps the bend it last had while it opens again.
    curve: closing ? toward(e.curve, target.curve, k) : e.curve,
    roll: closing ? toward(e.roll, happy > 0.5 ? 0 : target.roll, k) : e.roll,
    // They ease with the shut eye, so the laugh's ^ and the glad ∩ hold until the eye has opened.
    laugh: toward(e.laugh, beat?.laugh ?? 0, kc),
    happy: toward(e.happy, happy, kc),
    mouth: toward(e.mouth, Math.max(target.mouth, beat?.mouth ?? 0), km),
    eyeLift: toward(e.eyeLift, target.eyeLift + (moodLook?.lift ?? 0) * amount, k),
    squash: toward(
      e.squash,
      target.squash - (beat?.tall ?? 0) - (moodLook?.tall ?? 0) * amount - 0.012 * stance,
      k,
    ),
    antennaAngle: toward(
      e.antennaAngle,
      target.antennaAngle +
        (attending?.x ?? 0) * 7 * attention +
        25 * gather +
        22 * drowsy +
        (moodLook?.antenna ?? 0) * amount -
        4 * stance +
        (onWork?.swivel ?? 0),
      ks,
    ),
    antennaLength: toward(
      e.antennaLength,
      target.antennaLength +
        (beat?.perk ?? 0) -
        4 * gather -
        2.5 * drowsy +
        (moodLook?.perk ?? 0) * amount +
        1.2 * stance,
      k,
    ),
    lightScale: toward(e.lightScale, target.lightScale, k),
    smile: toward(
      e.smile,
      Math.max(
        target.smile,
        beat?.smile ?? 0,
        happy,
        (moodLook?.smile ?? 0) * amount,
        state === "idle" ? temper.smile : 0,
      ),
      k,
    ),
    dizzy: toward(e.dizzy, beat?.dizzy ?? 0, k),
    blush: toward(e.blush, Math.max(beat?.blush ?? 0, (moodLook?.blush ?? 0) * amount), ks),
    attention: toward(e.attention, Math.min(1, (attending?.attention ?? 0) * temper.pointer), ks),
  };

  // A mood eases in and out over a second or two; a new one shows once the last has faded.
  const wanted = sim.bearing.mood;
  let { moodName, moodLevel } = sim;
  const goal = wanted !== null && wanted.name === moodName ? wanted.strength : 0;
  moodLevel += (goal - moodLevel) * (1 - Math.exp(-dt * 1.8));
  if (moodLevel < 0.02 && (wanted?.name ?? null) !== moodName) {
    moodName = wanted?.name ?? null;
  }
  const ringTurn = (sim.ringTurn + dt * (workPose?.ring ?? 150)) % 360;

  return {
    ...current,
    time: T,
    random,
    eased,
    hop,
    air,
    jelly,
    swell,
    tilt,
    lagX,
    lagY,
    spin,
    spinTo,
    shift,
    gazeX,
    gazeY,
    pointerX,
    pointerY,
    lit,
    litAt,
    entering,
    act,
    actAt,
    actSide,
    recent,
    calls,
    quietSince,
    restX,
    restY,
    flickX,
    flickY,
    blinkAt: blinkedAt,
    nextGlance,
    nextFlick,
    nextAct,
    side,
    readX,
    readY,
    readLine,
    readUp,
    nextRead,
    moodName,
    moodLevel,
    ringTurn,
  };
}

/**
 * `sim` after `dt` seconds under reduced motion: it breathes, more slowly,
 * and blinks, and nothing else moves. Drawn with `restingFace`.
 */
export function restAvatar(sim: AvatarSim, dt: number): AvatarSim {
  "worklet";
  const rested = breathe(sim, dt, 0.6);
  // A tap is answered by the face alone, for a moment; the body stays where it stands.
  const answered = rested.act !== null && rested.time - rested.actAt > RESTING_ANSWER;
  return {
    ...rested,
    hop: REST,
    air: false,
    jelly: REST,
    spin: REST,
    spinTo: 0,
    shift: REST,
    entering: false,
    act: answered ? null : rested.act,
  };
}

/**
 * The face `sim` shows under reduced motion: its state's still form, with
 * its slow breath and its blinks, and for a moment after a tap the happy
 * closed eye; for a `stalled` turn, without the signal.
 */
export function restingFace(sim: AvatarSim, stalled = false): AvatarFace {
  "worklet";
  const still = stillFace(sim.state, sim.traits, stalled);
  const breath = breathOf(sim) * 0.7;
  if (answersTap(sim.act) && sim.time - sim.actAt < RESTING_ANSWER) {
    const laugh = sim.act === "giggle" ? 1 : 0;
    return { ...still, breath, blink: 0, shut: 1, roll: 0, laugh, happy: 1, smile: 1 };
  }
  const blink = POSES[sim.state].shut !== null ? 0 : blinkAt(sim.time - sim.blinkAt, sim.blinkFor);
  return { ...still, blink, breath };
}

/** The face `sim` shows now. */
export function avatarFace(sim: AvatarSim): AvatarFace {
  "worklet";
  const T = sim.time;
  const ph = sim.traits.phase;
  const state = sim.state;
  const m = motionAt(state, sim.traits, T);
  const wave = 0.5 + 0.5 * Math.sin(T * 7);
  const ping = (((T * 0.62 + ph) % 1) + 1) % 1;
  // A smiling, happy or dizzy eye does not blink.
  const e = sim.eased;
  const blink =
    (e.smile > 0.5 && POSES[state].smile === 0) || e.shut > 0.4 || e.dizzy > 0.4
      ? 0
      : blinkAt(T - sim.blinkAt, sim.blinkFor);
  const laughing = sim.act === "giggle" ? T - sim.actAt : 0;
  const laugh = giggleAt(laughing);
  // It leans back the way the act plays: away from that side.
  const side = sim.actSide;
  const face = compose(
    state,
    { ...e, eyeLift: e.eyeLift - laugh.eyeLift },
    { x: sim.gazeX.x, y: sim.gazeY.x },
    {
      hop: Math.min(0, sim.hop.x),
      bob: m.bob - laugh.rise,
      tilt: sim.tilt.x - laugh.lean * side,
      breath: breathOf(sim),
      squash: e.squash + sim.jelly.x - laugh.stretch,
      swell: sim.swell.x,
      spin: sim.spin.x,
      shift: sim.shift.x,
    },
    { x: sim.lagX.x + laugh.whip * side, y: sim.lagY.x },
    blink,
    { scale: 0.5 + 0.5 * Math.max(0, sim.lit.x), glow: glowAt(T - sim.litAt) },
    (T * 400) % 360,
    {
      ring: sim.ringTurn,
      ping,
      pingOpacity: (1 - ping) * 0.9,
      arcs: [0.35 + 0.65 * wave, 0.35 + 0.65 * (1 - wave)],
      dots: [0.6 + 0.4 * Math.sin(T * 4.2), 0.6 + 0.4 * Math.sin(T * 4.2 - 1.3)],
    },
  );
  // A laugh throws sparkles, and so does a milestone.
  const laughBurst = laughing - avatarGiggle.sparkles;
  const burst = laughBurst > 0 ? laughBurst : T - sim.sparkAt;
  return burst > 0 && burst < avatarSparkles.over ? { ...face, sparkles: burst } : face;
}
