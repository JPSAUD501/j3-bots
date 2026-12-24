// SPDX-License-Identifier: AGPL-3.0-or-later
import { REQUEST_BUCKETS, type TelemetryEvent, type TelemetryRequest } from "@j3-bots/contracts";

// How long clients' requests took, counted in memory by bucket: one event a
// request would be more traffic than the requests are worth. Buckets of many
// servers add up; their averages or percentiles would not.

/** How often the counts are told, in milliseconds. */
export const TELL_EVERY = 6 * 3_600_000;
/** A kind of request is told apart once one of it took longer than this. */
const SLOW = 250;
/** The most kinds told apart at a time: those that were slow most often. */
const MAX_APART = 10;

/** The calls of one kind, one count for each of `REQUEST_BUCKETS` and one for longer. */
type Counts = ReadonlyArray<number>;

type RequestTimes = ReadonlyMap<TelemetryRequest, Counts>;

export const none: RequestTimes = new Map();

const bucketOf = (millis: number): number => {
  const index = REQUEST_BUCKETS.findIndex((longest) => millis <= longest);
  return index === -1 ? REQUEST_BUCKETS.length : index;
};

const EMPTY: Counts = [...REQUEST_BUCKETS, null].map(() => 0);

const add = (a: Counts, b: Counts): Counts => a.map((count, index) => count + (b[index] ?? 0));

const slowCalls = (counts: Counts): number =>
  counts.slice(bucketOf(SLOW) + 1).reduce((sum, count) => sum + count, 0);

export const took = (
  times: RequestTimes,
  request: TelemetryRequest,
  millis: number,
): RequestTimes => {
  const at = bucketOf(millis);
  const counts = (times.get(request) ?? EMPTY).map((count, index) =>
    index === at ? count + 1 : count,
  );
  return new Map(times).set(request, counts);
};

const timed = (request: TelemetryRequest | null, counts: Counts): TelemetryEvent => {
  const [upTo50 = 0, upTo100 = 0, upTo250 = 0, upTo500 = 0, upTo1000 = 0] = counts;
  const [upTo2500 = 0, upTo5000 = 0, over5000 = 0] = counts.slice(5);
  return {
    event: "rpc.timed",
    properties: {
      request,
      upTo50,
      upTo100,
      upTo250,
      upTo500,
      upTo1000,
      upTo2500,
      upTo5000,
      over5000,
    },
  };
};

/** What `times` tells: all of them together, then the kinds that were slow. Nothing without a request. */
export const told = (times: RequestTimes): ReadonlyArray<TelemetryEvent> => {
  if (times.size === 0) return [];
  const apart = [...times]
    .filter(([, counts]) => slowCalls(counts) > 0)
    .sort(([, a], [, b]) => slowCalls(b) - slowCalls(a))
    .slice(0, MAX_APART);
  return [
    timed(null, [...times.values()].reduce(add, EMPTY)),
    ...apart.map(([request, counts]) => timed(request, counts)),
  ];
};
