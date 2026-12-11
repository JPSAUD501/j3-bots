// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * What makes one bot carry itself unlike another (decision 0189): its
 * temperament, which it sets from its job; the mood a real event left it in,
 * which fades on its own; the kind of work it is on; and the hour, which
 * makes an idle bot drowsier at night. The avatar's model (`avatarMotion.ts`)
 * reads them from an `AvatarBearing` and draws them; this file holds the
 * numbers, so the web and Android move alike.
 *
 * Its worklets take the values they use from where they are declared, as the
 * mobile app builds them, so each comes after everything of this file it uses
 * (apps/mobile/src/worklets.test.ts).
 */
import { neutralTemperament, type Temperament, type TemperamentLevel } from "./names.ts";

/**
 * The moods a bot shows at rest, each from an event that happened to it, and
 * none that asks anything of the operator: `proud` after work the operator
 * asked for, `relieved` once what blocked it clears, `focused` deep in long
 * work, `content` after any other turn it ended well, `calm` a while after,
 * and `sleepy` after a long while with nothing to do.
 */
export const avatarMoods = ["proud", "relieved", "focused", "content", "calm", "sleepy"] as const;

export type AvatarMoodName = (typeof avatarMoods)[number];

/** A mood and how strongly it shows now, 0 to 1: it fades as the event behind it grows old. */
export interface AvatarMoodNow {
  readonly name: AvatarMoodName;
  readonly strength: number;
}

/**
 * The kinds of work a working bot's pose tells apart, from the step it is on:
 * reading files, writing or editing them, browsing the web, running a
 * command, searching. Anything else is working in general.
 */
export const avatarWorks = ["reading", "writing", "browsing", "running", "searching"] as const;

export type AvatarWork = (typeof avatarWorks)[number];

/** Everything about a bot besides its state that changes how its avatar carries itself. */
export interface AvatarBearing {
  readonly temperament: Temperament;
  readonly mood: AvatarMoodNow | null;
  /** The kind of work it is on while it works; null for work of another kind. */
  readonly work: AvatarWork | null;
  /** How late it is for the operator, 0 by day to 1 deep in the night (`nightOf`). */
  readonly night: number;
}

/** A bot with no temperament, mood or work of its own to show, at midday. */
export const plainBearing: AvatarBearing = {
  temperament: neutralTemperament,
  mood: null,
  work: null,
  night: 0,
};

/**
 * What each level of each axis does, as `[low, mid, high]`. Factors on a time
 * (`breath`, `acts`, `glances`, `blinks`, `blink`) lengthen it above 1;
 * factors on a size scale it; the rest are added.
 *
 * - `energy.breath`, `depth`: how long a breath takes and how deep it goes; a
 *   calm bot breathes slower and deeper.
 * - `energy.acts`: the gap between the things it does by itself.
 * - `energy.answer`: how big its moves are, its answers to taps among them.
 * - `energy.stance`: how it stands, -1 settled to 1 up on its toes, its
 *   antenna up.
 * - `energy.drift`: how much its weight sways.
 * - `energy.blink`: how long a blink takes.
 * - `curiosity.glances`: the gap between its glances; `range` how far they go.
 * - `curiosity.pupil`: added to its pupil: a curious eye is wider.
 * - `curiosity.blinks`: the gap between its blinks: a curious eye blinks less.
 * - `curiosity.pointer`: how much the pointer close by draws it.
 * - `warmth.express`: how strongly a mood shows on it.
 * - `warmth.smile`: a slight smile under its eye at rest.
 * - `warmth.lean`: how far it leans toward the pointer or a teammate it looks at.
 */
export const temperamentMotion = {
  energy: {
    breath: [1.32, 1, 0.76],
    depth: [1.25, 1, 0.82],
    acts: [1.9, 1, 0.55],
    answer: [0.7, 1, 1.28],
    stance: [-1, 0, 1],
    drift: [0.6, 1, 1.4],
    blink: [1.35, 1, 0.85],
  },
  curiosity: {
    glances: [1.8, 1, 0.55],
    range: [0.5, 1, 1.3],
    pupil: [-0.45, 0, 0.55],
    blinks: [0.85, 1, 1.3],
    pointer: [0.6, 1, 1.35],
  },
  warmth: {
    express: [0.55, 1, 1.4],
    smile: [0, 0, 0.2],
    lean: [0.5, 1, 1.7],
  },
} as const satisfies {
  readonly [Axis in keyof Temperament]: Readonly<Record<string, readonly [number, number, number]>>;
};

/** A temperament as the numbers its avatar moves by (`temperamentMotion`). */
export interface TemperTraits {
  readonly energy: 0 | 1 | 2;
  readonly breath: number;
  readonly depth: number;
  readonly acts: number;
  readonly answer: number;
  readonly stance: number;
  readonly drift: number;
  readonly blink: number;
  readonly curiosity: 0 | 1 | 2;
  readonly glances: number;
  readonly range: number;
  readonly pupil: number;
  readonly blinks: number;
  readonly pointer: number;
  readonly warmth: 0 | 1 | 2;
  readonly express: number;
  readonly smile: number;
  readonly lean: number;
}

/** 0 for low, 1 for mid, 2 for high. */
function levelIndex(level: TemperamentLevel): 0 | 1 | 2 {
  "worklet";
  return level === "low" ? 0 : level === "high" ? 2 : 1;
}

/** The numbers `temperament` moves its avatar by. */
export function temperTraits(temperament: Temperament): TemperTraits {
  "worklet";
  const e = levelIndex(temperament.energy);
  const c = levelIndex(temperament.curiosity);
  const w = levelIndex(temperament.warmth);
  const { energy, curiosity, warmth } = temperamentMotion;
  return {
    energy: e,
    breath: energy.breath[e],
    depth: energy.depth[e],
    acts: energy.acts[e],
    answer: energy.answer[e],
    stance: energy.stance[e],
    drift: energy.drift[e],
    blink: energy.blink[e],
    curiosity: c,
    glances: curiosity.glances[c],
    range: curiosity.range[c],
    pupil: curiosity.pupil[c],
    blinks: curiosity.blinks[c],
    pointer: curiosity.pointer[c],
    warmth: w,
    express: warmth.express[w],
    smile: warmth.smile[w],
    lean: warmth.lean[w],
  };
}

/**
 * How a mood shows at its full strength, mostly in the eye, as offsets on the
 * state's pose, scaled by its warmth (`express`):
 *
 * - `lid`, `lidBottom`: the lids, 0 to 1, as a pose's; `slant` turns the upper
 *   lid's edge, in degrees, clockwise.
 * - `pupil`: added to its radius; `glint`: the glint larger by this share.
 * - `smile`, `blush`: the smile under the eye, the blush on its cheeks, 0 to 1.
 * - `lift`: the eye higher (negative) or lower in its place.
 * - `tall`: the body stretched up by this share; `perk` the antenna longer,
 *   `antenna` leaned this many degrees further, `lean` the body leaned
 *   forward.
 * - `breath`, `depth`: its breath slower and deeper by these factors; `acts`
 *   and `blinks` the gaps between its acts and its blinks longer.
 */
export interface MoodLook {
  readonly lid: number;
  readonly lidBottom: number;
  readonly slant: number;
  readonly pupil: number;
  readonly glint: number;
  readonly smile: number;
  readonly blush: number;
  readonly lift: number;
  readonly tall: number;
  readonly perk: number;
  readonly antenna: number;
  readonly lean: number;
  readonly breath: number;
  readonly depth: number;
  readonly acts: number;
  readonly blinks: number;
}

const look = (parts: Partial<MoodLook>): MoodLook => ({
  lid: 0,
  lidBottom: 0,
  slant: 0,
  pupil: 0,
  glint: 0,
  smile: 0,
  blush: 0,
  lift: 0,
  tall: 0,
  perk: 0,
  antenna: 0,
  lean: 0,
  breath: 1,
  depth: 1,
  acts: 1,
  blinks: 1,
  ...parts,
});

/**
 * Each mood's look. Proud stands tall with its eye up and bright and a broad
 * smile; relieved lets its lids and antenna down, breathes out deep and smiles
 * a little; focused narrows and slants its lid and leans in; content smiles and
 * blushes; calm softens its lids and slows; sleepy is heavy-lidded and droops.
 * A glad mood keeps its eye open and smiles under it: a lid pushed up from
 * below, on a face with no mouth, reads as a sad, teary eye.
 */
export const moodLooks: Readonly<Record<AvatarMoodName, MoodLook>> = {
  proud: look({
    pupil: 0.3,
    glint: 0.45,
    smile: 0.9,
    lift: -2.2,
    tall: 0.035,
    perk: 2.6,
    antenna: -7,
    lean: -2,
  }),
  relieved: look({
    lid: 0.24,
    smile: 0.4,
    lift: 0.6,
    tall: -0.012,
    perk: -1.2,
    antenna: 9,
    breath: 1.22,
    depth: 1.45,
  }),
  focused: look({
    lid: 0.12,
    lidBottom: 0.14,
    slant: -7,
    pupil: -0.5,
    lean: 3,
    perk: 1,
    blinks: 1.6,
  }),
  content: look({
    lid: 0.1,
    glint: 0.3,
    smile: 0.6,
    blush: 0.45,
    antenna: 3,
    breath: 1.1,
    acts: 1.2,
  }),
  calm: look({
    lid: 0.2,
    lidBottom: 0.04,
    antenna: 6,
    breath: 1.22,
    depth: 1.15,
    acts: 1.6,
    blinks: 1.15,
  }),
  sleepy: look({
    lid: 0.46,
    lidBottom: 0.1,
    pupil: -0.6,
    lift: 0.8,
    perk: -2.5,
    antenna: 18,
    breath: 1.45,
    depth: 1.35,
    acts: 2.4,
    blinks: 1.3,
  }),
};

/**
 * How each kind of work holds a working bot, as offsets on the working pose:
 * `lid`, `lidBottom` and `pupil` in place of its own, the antenna leaned
 * `antenna` degrees and `length` long, the body leaned `tilt`, and its ring
 * turning `ring` degrees a second. Where its eye goes is the model's
 * (`avatarMotion.ts`, `workStep` and `workLook`).
 *
 * - reading: the eye down on a page, open, jumping along each line and
 *   sweeping back to the next; the antenna bent over it like a lamp.
 * - writing: the eye low and narrowed, ticking along as it types, the body
 *   bent over and tapping out a burst, then a glance up at what it wrote.
 * - browsing: sitting back, the eye level and wide, gliding across a screen
 *   and resting on what it finds.
 * - running: the eye narrowed and fixed ahead, the antenna up and taut,
 *   humming, the ring turning fast and the body keeping a steady pulse.
 * - searching: the eye wide open, darting far from one spot to another, the
 *   body leaning with it and the antenna swivelling the other way.
 */
export const workLooks = {
  reading: { lid: 0.2, lidBottom: 0.06, pupil: 5.8, antenna: 44, length: 17, tilt: 4, ring: 110 },
  writing: { lid: 0.42, lidBottom: 0.2, pupil: 5, antenna: 18, length: 16, tilt: 6, ring: 170 },
  browsing: { lid: 0.08, lidBottom: 0, pupil: 6.8, antenna: 4, length: 18, tilt: -2, ring: 120 },
  running: { lid: 0.32, lidBottom: 0.26, pupil: 4.8, antenna: 0, length: 21, tilt: 0, ring: 300 },
  searching: { lid: 0, lidBottom: 0, pupil: 7.2, antenna: 0, length: 19, tilt: 0, ring: 160 },
} as const satisfies Readonly<
  Record<
    AvatarWork,
    {
      readonly lid: number;
      readonly lidBottom: number;
      readonly pupil: number;
      readonly antenna: number;
      readonly length: number;
      readonly tilt: number;
      readonly ring: number;
    }
  >
>;

/**
 * The night, for an idle bot (decision 0189): from `from` it grows drowsier,
 * as drowsy as `most` from `deep` to `until`, and by `gone` it is day again.
 * Hours of the operator's local day, 0 to 24.
 */
export const avatarNight = { from: 21.5, deep: 0.5, until: 5, gone: 7, most: 0.7 } as const;

/** How late `hour` is, 0 to 1 (`avatarNight`). */
export function nightOf(hour: number): number {
  const { from, deep, until, gone, most } = avatarNight;
  const h = ((hour % 24) + 24) % 24;
  const ease = (t: number) => {
    const c = Math.min(1, Math.max(0, t));
    return c * c * (3 - 2 * c);
  };
  // Past midnight, the hours count on from the evening's.
  const late = h < 12 ? h + 24 : h;
  if (late < from) return 0;
  if (late < deep + 24) return most * ease((late - from) / (deep + 24 - from));
  if (late < until + 24) return most;
  return most * (1 - ease((late - until - 24) / (gone - until)));
}

/**
 * Where a face centred at `from` looks to see one centred at `to`, both in
 * the same units: the eye's direction, each axis -1 to 1, turned fully
 * toward a face a width or more away.
 */
export function glanceToward(
  from: { readonly x: number; readonly y: number },
  to: { readonly x: number; readonly y: number },
  width: number,
): { readonly x: number; readonly y: number } {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy);
  if (length === 0) return { x: 0, y: 0 };
  const reach = Math.min(1, length / Math.max(1, width)) / length;
  return { x: dx * reach * 0.9, y: dy * reach * 0.7 };
}
