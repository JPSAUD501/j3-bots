// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserHostError, BrowserViewArea } from "@j3-bots/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

/**
 * How long after the person here last used a tab a viewer's area may be
 * laid out on it again: their input drops it at once.
 */
export const PERSON_QUIET_MS = 10_000;

/** A tab's page, as it takes the area of a viewer on another device (`tab.emulate`). */
export interface ViewerArea {
  /** The area the server asked the page to take: null once the viewer holds it no more. */
  readonly asked: (area: BrowserViewArea | null) => Effect.Effect<void, BrowserHostError>;
  /** The person here used the tab: it is theirs, at its own size, until they leave it be. */
  readonly personUsed: Effect.Effect<void>;
}

/**
 * The viewer's area of one tab: laid out with `emulate` while it is asked
 * for, and never while the person here uses the tab. Their input gives the
 * page its own size back at once, and the area is taken again once they
 * have left the tab be for `PERSON_QUIET_MS`, on a fiber `fork` runs.
 */
export const makeViewerArea = (options: {
  readonly emulate: (area: BrowserViewArea | null) => Effect.Effect<void, BrowserHostError>;
  readonly fork: (effect: Effect.Effect<void>) => void;
}): ViewerArea => {
  let wanted: BrowserViewArea | null = null;
  let applied = false;
  let personAt = Number.NEGATIVE_INFINITY;
  let waiting = false;

  const fit = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const area = wanted !== null && now - personAt >= PERSON_QUIET_MS ? wanted : null;
    if (area === null && !applied) return;
    applied = area !== null;
    yield* options.emulate(area);
  });
  /** Takes the area once the person here leaves the tab be, if they used it lately. */
  const awaitQuiet = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    if (waiting || wanted === null || now - personAt >= PERSON_QUIET_MS) return;
    waiting = true;
    const quiet = Effect.gen(function* () {
      for (;;) {
        const left = personAt + PERSON_QUIET_MS - (yield* Clock.currentTimeMillis);
        if (left <= 0) return;
        yield* Effect.sleep(left);
      }
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          waiting = false;
        }),
      ),
      Effect.andThen(fit),
      Effect.ignore,
    );
    options.fork(quiet);
  });

  return {
    asked: (area) =>
      Effect.suspend(() => {
        wanted = area;
        return Effect.andThen(fit, awaitQuiet);
      }),
    personUsed: Effect.gen(function* () {
      personAt = yield* Clock.currentTimeMillis;
      if (applied) yield* Effect.ignore(fit);
      yield* awaitQuiet;
    }),
  };
};
