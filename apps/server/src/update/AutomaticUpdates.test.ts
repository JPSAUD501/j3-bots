// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import type { UpdateFailure } from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";
import { type Facts, look, type Quiet } from "./AutomaticUpdates.ts";

const T0 = DateTime.makeUnsafe("2026-12-01T10:00:00Z");
const minutes = (n: number) => DateTime.add(T0, { minutes: n });

const facts = (more: Partial<Facts> = {}): Facts => ({
  on: true,
  runs: { canUpdate: { _tag: "able" }, state: { _tag: "idle" }, lastResult: null },
  available: "0.25.0",
  bots: 0,
  now: T0,
  ...more,
});

const lastResult = (
  to: string,
  outcome: "done" | "rolled-back" | "failed",
  reason: UpdateFailure | null,
): Facts["runs"] => ({
  canUpdate: { _tag: "able" },
  state: { _tag: "idle" },
  lastResult: { outcome, from: "0.24.0", to, at: T0, by: null, reason, detail: null },
});

/** Looks once a minute from `quiet`, with `at(minute)` the facts then; the minute it started, if any. */
const watch = (quiet: Quiet, until: number, at: (minute: number) => Facts) => {
  let now = quiet;
  for (let minute = 0; minute <= until; minute++) {
    const taken = look(now, at(minute));
    now = taken.next;
    if (taken.start !== null) return { minute, version: taken.start };
  }
  return null;
};

const NOT_YET: Quiet = { since: null };

describe("the server updating itself", () => {
  it("starts only once no bot has had work running for ten minutes", () => {
    assert.deepStrictEqual(
      watch(NOT_YET, 30, (minute) => facts({ now: minutes(minute) })),
      { minute: 10, version: "0.25.0" },
    );
    // Work at minute 6 starts the wait again.
    assert.deepStrictEqual(
      watch(NOT_YET, 30, (minute) => facts({ now: minutes(minute), bots: minute === 6 ? 1 : 0 })),
      { minute: 17, version: "0.25.0" },
    );
  });

  it("never starts while switched off, unable, already updating, or with nothing newer", () => {
    const never = (more: Partial<Facts>) =>
      watch(NOT_YET, 60, (minute) => facts({ now: minutes(minute), ...more }));
    assert.isNull(never({ on: false }));
    assert.isNull(never({ available: null }));
    assert.isNull(
      never({
        runs: {
          canUpdate: { _tag: "unable", reason: "desktop-managed", command: null },
          state: { _tag: "idle" },
          lastResult: null,
        },
      }),
    );
    assert.isNull(
      never({
        runs: { canUpdate: { _tag: "able" }, state: { _tag: "restarting" }, lastResult: null },
      }),
    );
    assert.isNull(never({ bots: 2 }));
  });

  it("leaves a release whose update rolled back to the operator, and tries a newer one", () => {
    const rolledBack = lastResult("0.25.0", "rolled-back", "health-check");
    assert.isNull(
      watch(NOT_YET, 60, (minute) => facts({ now: minutes(minute), runs: rolledBack })),
    );
    assert.deepStrictEqual(
      watch(NOT_YET, 60, (minute) =>
        facts({ now: minutes(minute), runs: rolledBack, available: "0.25.1" }),
      ),
      { minute: 10, version: "0.25.1" },
    );
  });

  it("tries again a release it gave up on because work began while it ran", () => {
    const gaveUp = lastResult("0.25.0", "rolled-back", "work-running");
    assert.deepStrictEqual(
      watch(NOT_YET, 60, (minute) => facts({ now: minutes(minute), runs: gaveUp })),
      { minute: 10, version: "0.25.0" },
    );
  });
});
