// SPDX-License-Identifier: AGPL-3.0-or-later
import { type CountBucket, countBucket, TelemetryClient, TelemetryEvent } from "@j3-bots/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

// How often a thing that went wrong is told. One that goes on happening (a
// crash in a loop, an engine that does not start) would otherwise fill the
// queue and the person's connection with the same words: the first is told at
// once, then one an hour with how many times it happened since. What was told
// is kept across restarts, as a crash is one.

/** The events that say something went wrong, which are told this way. */
export type Problem = Extract<
  TelemetryEvent,
  { readonly event: "error.caught" | "process.ended" | "engine.ended" }
>;

export const isProblem = (event: TelemetryEvent): event is Problem =>
  event.event === "error.caught" ||
  event.event === "process.ended" ||
  event.event === "engine.ended";

/** Whether it can happen many times a second: an end, of a process or of the engine, cannot. */
export const mayFlood = (problem: Problem): boolean =>
  problem.event === "error.caught" && problem.properties.severity === "defect";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** The most different problems told within an hour. */
const MAX_DISTINCT = 20;
/** The most told in a UTC day. */
export const MAX_A_DAY = 50;
/** Past this many in a day none is told again, so those that go on leave room for a new one. */
const MAX_AGAIN = 30;
/** The frames that tell two errors of one type apart. */
const KEY_FRAMES = 3;

const keyOf = (problem: Problem): string => {
  switch (problem.event) {
    case "error.caught": {
      const { process, severity, code, errors } = problem.properties;
      const places = errors[0]?.frames.slice(0, KEY_FRAMES) ?? [];
      return JSON.stringify([process, severity, code, errors.map((each) => each.type), places]);
    }
    case "process.ended":
      return JSON.stringify([problem.event, problem.properties.process, problem.properties.reason]);
    case "engine.ended":
      return JSON.stringify([problem.event, problem.properties.reason]);
  }
};

export interface Told {
  readonly problem: Problem;
  readonly client: TelemetryClient | undefined;
}

interface Seen extends Told {
  readonly toldAt: number;
  /** How many more times it happened since. */
  readonly repeats: number;
}

export interface Problems {
  /** The UTC day `toldToday` counts, by its number since 1970. */
  readonly day: number;
  readonly toldToday: number;
  /**
   * What was told in the last hour or today, or happened since it was, by what
   * tells one from another: one that comes back later in the day goes on, and
   * is not new.
   */
  readonly seen: ReadonlyMap<string, Seen>;
}

export const none: Problems = { day: 0, toldToday: 0, seen: new Map() };

/** `problems` with nothing held back. What the day told still counts. */
export const forgotten = (problems: Problems): Problems => ({ ...problems, seen: new Map() });

/** Whether it was told within the hour. A clock set back since says nothing, so it was not. */
const isRecent = (seen: Seen, now: number): boolean =>
  now >= seen.toldAt && now - seen.toldAt < HOUR;

/** Whether it takes one of the hour's places: it was told within it, or waits to be told again. */
const isHeld = (seen: Seen, now: number): boolean => seen.repeats > 0 || isRecent(seen, now);

const dayOf = (time: number): number => Math.floor(time / DAY);

/** `problems` at `now`: a new day counts from none, and what did not come back in its day goes. */
const at = (problems: Problems, now: number): Problems => {
  const day = dayOf(now);
  return {
    day,
    toldToday: day === problems.day ? problems.toldToday : 0,
    seen: new Map(
      [...problems.seen].filter(([, seen]) => isHeld(seen, now) || dayOf(seen.toldAt) === day),
    ),
  };
};

const repeated = <P extends Problem>(problem: P, repeats: CountBucket): P => ({
  ...problem,
  properties: { ...problem.properties, repeats },
});

/** Tells `seen` now, and counts anew from here. */
const tell = (
  problems: Problems,
  key: string,
  { problem, client, repeats }: Seen,
  now: number,
): readonly [Told, Problems] => [
  { problem: repeated(problem, countBucket(repeats)), client },
  {
    ...problems,
    toldToday: problems.toldToday + 1,
    seen: new Map(problems.seen).set(key, { problem, client, toldAt: now, repeats: 0 }),
  },
];

/** `told` happened at `now`: what is to be told of it now, if anything. */
export const happened = (
  before: Problems,
  told: Told,
  now: number,
): readonly [Told | undefined, Problems] => {
  const problems = at(before, now);
  const key = keyOf(told.problem);
  const seen = problems.seen.get(key);
  if (seen === undefined) {
    const held = [...problems.seen.values()].filter((each) => isHeld(each, now)).length;
    return held >= MAX_DISTINCT || problems.toldToday >= MAX_A_DAY
      ? [undefined, problems]
      : tell(problems, key, { ...told, toldAt: now, repeats: 0 }, now);
  }
  const again: Seen = { ...told, toldAt: seen.toldAt, repeats: seen.repeats + 1 };
  return isRecent(seen, now) || problems.toldToday >= MAX_AGAIN
    ? [undefined, { ...problems, seen: new Map(problems.seen).set(key, again) }]
    : tell(problems, key, again, now);
};

/** What is to be told again at `now`: each problem last told an hour ago or more that happened since. */
export const due = (before: Problems, now: number): readonly [ReadonlyArray<Told>, Problems] => {
  let problems = at(before, now);
  const again: Array<Told> = [];
  for (const [key, seen] of problems.seen) {
    if (problems.toldToday >= MAX_AGAIN) break;
    if (seen.repeats === 0 || isRecent(seen, now)) continue;
    const [told, next] = tell(problems, key, seen, now);
    again.push(told);
    problems = next;
  }
  return [again, problems];
};

const Saved = Schema.fromJsonString(
  Schema.Struct({
    version: Schema.String,
    day: Schema.Number,
    toldToday: Schema.Number,
    seen: Schema.Array(
      Schema.Struct({
        problem: TelemetryEvent,
        client: Schema.NullOr(TelemetryClient),
        toldAt: Schema.Number,
        repeats: Schema.Number,
      }),
    ),
  }),
);
const encodeSaved = Schema.encodeSync(Saved);
const decodeSaved = Schema.decodeUnknownOption(Saved);

/** `problems` as the text the next start reads, by the release `version`. */
export const saved = ({ day, toldToday, seen }: Problems, version: string): string =>
  encodeSaved({
    version,
    day,
    toldToday,
    seen: [...seen.values()].map((each) => ({ ...each, client: each.client ?? null })),
  });

/**
 * What `text` holds. What another release held back is not told by this one,
 * whose version the event would carry; a text that does not read holds nothing.
 */
export const restored = (text: string | null, version: string): Problems =>
  Option.match(decodeSaved(text), {
    onNone: () => none,
    onSome: ({ version: by, day, toldToday, seen }): Problems => ({
      day,
      toldToday,
      seen: new Map(
        by === version
          ? seen.flatMap(({ problem, client, toldAt, repeats }) =>
              isProblem(problem)
                ? [[keyOf(problem), { problem, client: client ?? undefined, toldAt, repeats }]]
                : [],
            )
          : [],
      ),
    }),
  });
