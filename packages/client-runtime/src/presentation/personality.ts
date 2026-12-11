// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * How a bot carries itself in its avatar besides its state (decision 0189),
 * from what the server says of it: the temperament it set from its job, the
 * mood what last happened to it left it in, the kind of work it is on, the
 * hour, and the moments worth a little show. A mood is read only from an
 * event the server reports (`Bot.moment`) and fades on its own, so a bot
 * never shows one without the event behind it. The avatar's model draws all
 * of it (`avatarMotion.ts`, `@j3-bots/design-tokens`).
 */
import type { Bot, BotId, BotMoment, BotState } from "@j3-bots/contracts";
import {
  type AvatarBearing,
  type AvatarMoodNow,
  type AvatarWork,
  neutralTemperament,
  nightOf,
} from "@j3-bots/design-tokens";
import * as DateTime from "effect/DateTime";

const MINUTE = 60_000;

/**
 * When each mood shows, in ms from the event behind it. `proud`, `relieved`
 * and `content` are strongest at once and fade over their span; `focused`,
 * `calm` and `sleepy` grow from their start to full strength.
 */
export const moodTimes = {
  focused: { from: 3 * MINUTE, full: 8 * MINUTE },
  proud: 6 * MINUTE,
  relieved: 4 * MINUTE,
  content: 5 * MINUTE,
  calm: { from: 20 * MINUTE, full: 30 * MINUTE },
  sleepy: { from: 90 * MINUTE, full: 120 * MINUTE },
} as const;

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

/** 0 to 1 as `age` goes from `from` to `full`. */
const growing = (age: number, span: { readonly from: number; readonly full: number }): number =>
  clamp01((age - span.from) / (span.full - span.from));

/** 1 at once, held a while, then down to 0 at `span`. */
const fading = (age: number, span: number): number =>
  age < 0 || age >= span ? 0 : 1 - (age / span) ** 2;

const mood = (name: AvatarMoodNow["name"], strength: number): AvatarMoodNow | null =>
  strength > 0 ? { name, strength } : null;

/**
 * The mood `bot` shows at `now`, epoch ms, or null for none. A bot that
 * waits on the operator or is blocked shows none: what it needs comes first.
 * At work, long work makes it focused, and a turn that set off again after a
 * failure leaves it relieved a while. Idle, work the operator asked for
 * leaves it proud, a recovery relieved, any other turn it ended well
 * content; long after, it is calm, then sleepy.
 */
export function botMood(bot: Pick<Bot, "state" | "moment">, now: number): AvatarMoodNow | null {
  const { state, moment } = bot;
  const recovered = moment?.recovered ?? null;
  const relieved =
    recovered === null ? 0 : fading(now - DateTime.toEpochMillis(recovered), moodTimes.relieved);
  switch (state._tag) {
    case "waiting":
    case "blocked":
      return null;
    case "thinking":
    case "working":
      return (
        mood("focused", growing(now - DateTime.toEpochMillis(state.since), moodTimes.focused)) ??
        mood("relieved", relieved)
      );
    case "idle": {
      const finished = moment?.finished ?? null;
      if (finished === null) return mood("relieved", relieved);
      const age = now - DateTime.toEpochMillis(finished.at);
      return (
        (finished.asked && finished.worked > 0
          ? mood("proud", fading(age, moodTimes.proud))
          : null) ??
        mood("relieved", relieved) ??
        mood("content", fading(age, moodTimes.content)) ??
        mood("sleepy", growing(age, moodTimes.sleepy)) ??
        mood("calm", growing(age, moodTimes.calm))
      );
    }
  }
}

/**
 * The kind of work a working bot is on, from the step it is on, or null for
 * any other: its avatar then works in general.
 */
export function avatarWork(state: BotState): AvatarWork | null {
  if (state._tag !== "working") return null;
  if (state.tool === "browser" || state.tool === "web-page" || state.activityKind === "web") {
    return "browsing";
  }
  switch (state.activityKind) {
    case "edit":
      return "writing";
    case "read":
      return "reading";
    case "command":
      return "running";
    case "search":
      return "searching";
    default:
      return null;
  }
}

/**
 * How `bot` carries itself at `now`, epoch ms, when the operator's clock
 * reads `hour` (0 to 24, with its minutes): a bot that has not set its
 * temperament yet shows the middle of every axis.
 */
export function bearingOf(
  bot: Pick<Bot, "state" | "moment" | "temperament">,
  now: number,
  hour: number,
): AvatarBearing {
  return {
    temperament: bot.temperament ?? neutralTemperament,
    mood: botMood(bot, now),
    work: avatarWork(bot.state),
    night: nightOf(hour),
  };
}

/** The moments an avatar marks with a little show. */
export type MomentPoke = "done" | "first" | "milestone" | "composed";

/** A moment to mark, and what tells it from every other: it plays once. */
export interface MomentToPlay {
  readonly key: string;
  readonly poke: MomentPoke;
}

/** How long after it happened a moment still plays, in ms: a client that hears of it later lets it pass. */
export const MOMENT_FRESH = 45_000;

/** The counts of work done well that are a milestone. */
export const milestoneCounts: ReadonlyArray<number> = [10, 25, 50, 100, 250, 500, 1000];

/** How long work the operator asked for runs, in seconds, to be a big task done. */
export const BIG_TASK_SECONDS = 600;

/**
 * The moment `moment` has to mark at `now`, epoch ms, or null: a bot back on
 * its feet after a failure composes itself; one that ended its first task,
 * reached a milestone or ended a big task the operator asked for marks it.
 * The newest of them plays, and only while fresh.
 */
export function momentToPlay(moment: BotMoment | null, now: number): MomentToPlay | null {
  if (moment === null) return null;
  const fresh = (at: DateTime.Utc) => now - DateTime.toEpochMillis(at) < MOMENT_FRESH;
  const finished = moment.finished;
  if (finished !== null && finished.worked > 0 && fresh(finished.at)) {
    const key = (poke: MomentPoke) => `${poke}:${DateTime.toEpochMillis(finished.at)}`;
    if (finished.count === 1 && finished.asked) return { key: key("first"), poke: "first" };
    if (milestoneCounts.includes(finished.count)) {
      return { key: key("milestone"), poke: "milestone" };
    }
    if (finished.asked && finished.worked >= BIG_TASK_SECONDS) {
      return { key: key("done"), poke: "done" };
    }
  }
  const recovered = moment.recovered;
  if (recovered !== null && fresh(recovered)) {
    return { key: `composed:${DateTime.toEpochMillis(recovered)}`, poke: "composed" };
  }
  return null;
}

/**
 * Whom each member of a room looks at while the room works: the first member
 * answering other than itself. A member with nobody to look at is left out.
 */
export function roomGlances(
  members: ReadonlyArray<BotId>,
  answering: ReadonlyArray<BotId>,
): ReadonlyMap<BotId, BotId> {
  const looks = new Map<BotId, BotId>();
  for (const member of members) {
    const toward = answering.find((other) => other !== member && members.includes(other));
    if (toward !== undefined) looks.set(member, toward);
  }
  return looks;
}

/** The members who stopped answering since `before`: each has just finished its part. */
export function finishedAnswering(
  before: ReadonlyArray<BotId>,
  now: ReadonlyArray<BotId>,
): ReadonlyArray<BotId> {
  return before.filter((member) => !now.includes(member));
}

/** One key for a pair of bots, whichever comes first. */
export const pairKey = (a: BotId, b: BotId): string => (a < b ? `${a}|${b}` : `${b}|${a}`);

/** How many rooms two bots must share to greet each other. */
export const CLOSE_ROOMS = 2;

/** The pairs of bots that work together often: they share `CLOSE_ROOMS` rooms or more (`pairKey`). */
export function closeTeammates(
  rooms: ReadonlyArray<{ readonly members: ReadonlyArray<BotId> }>,
): ReadonlySet<string> {
  const shared = new Map<string, number>();
  for (const room of rooms) {
    const members = [...new Set(room.members)];
    for (const [i, a] of members.entries()) {
      for (const b of members.slice(i + 1)) {
        const key = pairKey(a, b);
        shared.set(key, (shared.get(key) ?? 0) + 1);
      }
    }
  }
  return new Set([...shared].flatMap(([key, n]) => (n >= CLOSE_ROOMS ? [key] : [])));
}

/** The operator's day as `YYYY-MM-DD` in their own zone, for marking the day's first open. */
export const localDay = (date: Date): string =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

/** The operator's hour, 0 to 24 with its minutes, in their own zone. */
export const localHour = (date: Date): number => date.getHours() + date.getMinutes() / 60;
