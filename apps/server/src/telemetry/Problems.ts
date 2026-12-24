// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type CountBucket,
  countBucket,
  type TelemetryClient,
  type TelemetryEvent,
} from "@j3-bots/contracts";

// How often a thing that went wrong is told. One that goes on happening (a
// crash in a loop, an engine that does not start) would otherwise fill the
// queue and the person's connection with the same words: the first is told at
// once, then one an hour with how many times it happened since. A day tells
// `MAX_A_DAY` at most, however often the server starts.

/** The events that say something went wrong, which are told this way. */
export type Problem = Extract<
  TelemetryEvent,
  { readonly event: "error.caught" | "process.ended" | "engine.ended" }
>;

export const isProblem = (event: TelemetryEvent): event is Problem =>
  event.event === "error.caught" ||
  event.event === "process.ended" ||
  event.event === "engine.ended";

const HOUR = 3_600_000;
/** The most different problems told within an hour. */
const MAX_DISTINCT = 20;
export const MAX_A_DAY = 50;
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

/** What happened in the last hour, by what tells one problem from another. */
type Problems = ReadonlyMap<string, Seen>;

export const none: Problems = new Map();

const repeated = <P extends Problem>(problem: P, repeats: CountBucket): P => ({
  ...problem,
  properties: { ...problem.properties, repeats },
});

const withRepeats = ({ problem, client, repeats }: Seen): Told => ({
  problem: repeated(problem, countBucket(repeats)),
  client,
});

/** `told` happened at `now`: what is to be told of it now, if anything. */
export const happened = (
  problems: Problems,
  told: Told,
  now: number,
): readonly [Told | undefined, Problems] => {
  const key = keyOf(told.problem);
  const seen = problems.get(key);
  if (seen === undefined && problems.size >= MAX_DISTINCT) return [undefined, problems];
  const next: Seen =
    seen === undefined
      ? { ...told, toldAt: now, repeats: 0 }
      : { ...told, toldAt: seen.toldAt, repeats: seen.repeats + 1 };
  return [seen === undefined ? withRepeats(next) : undefined, new Map(problems).set(key, next)];
};

/**
 * What is to be told again at `now`: each problem last told an hour ago or
 * more that happened since, or, at the server's stop, each that did. One that
 * did not happen again for an hour is forgotten.
 */
export const due = (
  problems: Problems,
  now: number,
  stopping: boolean,
): readonly [ReadonlyArray<Told>, Problems] => {
  const told: Array<Told> = [];
  const left = new Map<string, Seen>();
  for (const [key, seen] of problems) {
    if (!stopping && now - seen.toldAt < HOUR) {
      left.set(key, seen);
    } else if (seen.repeats > 0) {
      told.push(withRepeats(seen));
      left.set(key, { ...seen, toldAt: now, repeats: 0 });
    }
  }
  return [told, left];
};
