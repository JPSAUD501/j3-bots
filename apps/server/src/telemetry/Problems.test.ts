// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { TelemetryErrorType } from "@j3-bots/contracts";
import * as Problems from "./Problems.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** A UTC midnight. */
const DAY = 20_000 * 24 * HOUR;

const CRASH: Problems.Problem = {
  event: "process.ended",
  properties: { process: "server", reason: "crashed", ranFor: "1-10m", repeats: "0" },
};

/** An error in the server's own code, at `line` of its bundle. */
const errorAt = (line: number): Problems.Problem => ({
  event: "error.caught",
  properties: {
    process: "server",
    severity: "defect",
    code: null,
    foreignFrames: "0",
    repeats: "0",
    errors: [
      {
        type: TelemetryErrorType.make("TypeError"),
        frames: [{ file: "server/bin.mjs", line, column: 7 }],
      },
    ],
  },
});

/** A server, as a clock and what it keeps: each restart reads what the one before it kept. */
const server = () => {
  let problems = Problems.none;
  const told: Array<string> = [];
  const tell = (each: Problems.Told) => void told.push(each.problem.properties.repeats);
  return {
    told,
    happens: (problem: Problems.Problem, now: number) => {
      const [due, next] = Problems.happened(problems, { problem, client: undefined }, now);
      problems = next;
      if (due !== undefined) tell(due);
    },
    round: (now: number) => {
      const [again, next] = Problems.due(problems, now);
      problems = next;
      again.forEach(tell);
    },
    restarts: (version = "0.30.0") => {
      problems = Problems.restored(Problems.saved(problems, "0.30.0"), version);
    },
  };
};

describe("how often a problem is told", () => {
  it("tells one that comes in a loop at once, then each hour with how often it came", () => {
    const { told, happens, round } = server();
    for (let minute = 0; minute < 60; minute++) happens(errorAt(1), DAY + minute * MINUTE);
    round(DAY + 59 * MINUTE);
    assert.deepStrictEqual(told, ["0"]);
    round(DAY + HOUR);
    assert.deepStrictEqual(told, ["0", "11+"]);
    // It stopped, so nothing is told until it comes back.
    round(DAY + 2 * HOUR);
    assert.deepStrictEqual(told, ["0", "11+"]);
    happens(errorAt(1), DAY + 3 * HOUR);
    assert.deepStrictEqual(told, ["0", "11+", "1"]);
  });

  it("holds a crash in a loop to the same, though each one starts the server again", () => {
    const { told, happens, restarts } = server();
    for (let minute = 0; minute <= 60; minute += 20) {
      happens(CRASH, DAY + minute * MINUTE);
      restarts();
    }
    assert.deepStrictEqual(told, ["0", "2-3"]);
    // The release that took its place tells its own crash at once.
    restarts("0.30.1");
    happens(CRASH, DAY + HOUR + MINUTE);
    assert.deepStrictEqual(told, ["0", "2-3", "0"]);
  });

  it("tells so many a day and no more, and leaves room for a new one past those that go on", () => {
    const { told, happens, round, restarts } = server();
    for (let hour = 0; hour < 20; hour++) {
      for (const line of [1, 2, 3]) happens(errorAt(line), DAY + hour * HOUR);
      happens(errorAt(1), DAY + hour * HOUR + MINUTE);
      round(DAY + hour * HOUR + MINUTE);
      restarts();
    }
    assert.strictEqual(told.length, 30);
    for (let line = 100; line < 200; line++) happens(errorAt(line), DAY + 20 * HOUR + line);
    assert.isAtMost(told.length, Problems.MAX_A_DAY);
    assert.isAbove(told.length, 30);
    const today = told.length;
    happens(errorAt(1), DAY + 24 * HOUR);
    assert.strictEqual(told.length, today + 1);
  });
});
