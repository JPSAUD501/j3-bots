// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import type { BrowserViewArea } from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { makeViewerArea, PERSON_QUIET_MS } from "./viewerArea.ts";

const phone: BrowserViewArea = { width: 390, height: 720, scale: 3, touch: true };

/** A tab's viewer area, with what the page was laid out at, in order. */
const area = Effect.gen(function* () {
  const laidOut: Array<BrowserViewArea | null> = [];
  const forkScoped = Effect.runForkWith(yield* Effect.context<never>());
  const viewer = makeViewerArea({
    emulate: (at) => Effect.sync(() => void laidOut.push(at)),
    fork: (quiet) => void forkScoped(quiet),
  });
  return { viewer, laidOut };
});

describe("a desktop tab's viewer area", () => {
  it.effect("lays the page out at the viewer's area, and at its own once it is asked no more", () =>
    Effect.gen(function* () {
      const { viewer, laidOut } = yield* area;
      yield* viewer.asked(phone);
      yield* viewer.asked(null);
      assert.deepStrictEqual(laidOut, [phone, null]);
    }),
  );

  it.effect(
    "gives the person here the page at its own size as they use it, and the viewer's again once they leave it be",
    () =>
      Effect.gen(function* () {
        const { viewer, laidOut } = yield* area;
        yield* viewer.asked(phone);
        yield* viewer.personUsed;
        assert.deepStrictEqual(laidOut, [phone, null]);

        // Still using it: the area waits from their last input.
        yield* TestClock.adjust(PERSON_QUIET_MS / 2);
        yield* viewer.personUsed;
        yield* TestClock.adjust(PERSON_QUIET_MS - 1);
        assert.deepStrictEqual(laidOut, [phone, null]);
        yield* TestClock.adjust(1);
        assert.deepStrictEqual(laidOut, [phone, null, phone]);
      }),
  );

  it.effect(
    "waits for the person here to leave the tab be before taking an area asked meanwhile",
    () =>
      Effect.gen(function* () {
        const { viewer, laidOut } = yield* area;
        yield* viewer.personUsed;
        yield* viewer.asked(phone);
        assert.deepStrictEqual(laidOut, []);
        yield* TestClock.adjust(PERSON_QUIET_MS);
        assert.deepStrictEqual(laidOut, [phone]);
      }),
  );
});
