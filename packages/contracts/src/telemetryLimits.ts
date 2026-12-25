// SPDX-License-Identifier: AGPL-3.0-or-later

// How usage data reduces what it measures, apart from telemetry.ts's schemas:
// what makes a report as a page breaks loads this alone, and not Effect.

export const COUNT_BUCKETS = ["0", "1", "2-3", "4-10", "11+"] as const;

export const countBucket = (count: number): (typeof COUNT_BUCKETS)[number] =>
  count <= 0 ? "0" : count === 1 ? "1" : count <= 3 ? "2-3" : count <= 10 ? "4-10" : "11+";

/** The longest a measurement says something took; anything longer says this. */
const MAX_MILLIS = 600_000;

/**
 * A duration as a measurement sends it: to 10 ms below a second and to 100 ms
 * above, ten minutes at most, so it says how slow something was and no more.
 */
export const roundedMillis = (millis: number): number => {
  const step = millis < 1_000 ? 10 : 100;
  return Math.min(MAX_MILLIS, Math.max(0, Math.round(millis / step) * step));
};

/** The most errors of a chain of causes one report holds, and the most frames of each. */
export const MAX_ERROR_CHAIN = 3;
export const MAX_ERROR_FRAMES = 30;
