// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { travelBetween } from "./screenTravel.ts";

describe("travelBetween", () => {
  it("takes from a tenth to a third of a second, and none to stay", () => {
    assert.strictEqual(travelBetween({ x: 5, y: 5 }, { x: 5, y: 5 }).ms, 0);
    assert.isAtLeast(travelBetween({ x: 0, y: 0 }, { x: 3, y: 0 }).ms, 100);
    assert.isAtMost(travelBetween({ x: 0, y: 0 }, { x: 9000, y: 4000 }).ms, 333);
  });

  it("only ever goes on towards its end, and arrives exactly", () => {
    const way = travelBetween({ x: 10, y: 900 }, { x: 813, y: 77.5 });
    const xs = Array.from({ length: 51 }, (_, step) => way.at(step / 50).x);
    assert.deepStrictEqual(
      xs,
      [...xs].toSorted((a, b) => a - b),
    );
    assert.deepStrictEqual(way.at(1), { x: 813, y: 77.5 });
  });
});
