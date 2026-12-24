// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import { TelemetryRequest } from "@j3-bots/contracts";
import { none, told, took } from "./requestTimes.ts";

it("counts every request once, and tells apart only the kinds that were slow", () => {
  const calls: ReadonlyArray<readonly [string, number]> = [
    ["roster.list", 3],
    ["roster.list", 50],
    ["messages.send", 51],
    ["messages.send", 251],
    ["files.read", 5_000],
    ["files.read", 5_001],
  ];
  const times = calls.reduce(
    (all, [request, millis]) => took(all, TelemetryRequest.make(request), millis),
    none,
  );
  const zero = {
    upTo50: 0,
    upTo100: 0,
    upTo250: 0,
    upTo500: 0,
    upTo1000: 0,
    upTo2500: 0,
    upTo5000: 0,
    over5000: 0,
  };
  assert.deepStrictEqual<unknown>(
    told(times).map((event) => event.properties),
    [
      { ...zero, request: null, upTo50: 2, upTo100: 1, upTo500: 1, upTo5000: 1, over5000: 1 },
      { ...zero, request: "files.read", upTo5000: 1, over5000: 1 },
      { ...zero, request: "messages.send", upTo100: 1, upTo500: 1 },
    ],
  );
});
