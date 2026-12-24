// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestDatabase from "../testing/database.ts";
import * as TelemetryStore from "./TelemetryStore.ts";

it.effect("lists what happened last first, whatever order a batch had it in", () =>
  Effect.gen(function* () {
    const store = yield* TelemetryStore.TelemetryStore;
    const at = (second: number) => ({
      uuid: `${second}`,
      body: JSON.stringify({ timestamp: `2026-12-24T18:08:0${second}.000Z` }),
    });
    // What went wrong leaves first, though it happened after the rest.
    yield* store.keepSent([at(9), at(7), at(8)], DateTime.makeUnsafe("2026-12-24T18:09:00Z"));
    assert.deepStrictEqual(
      yield* store.sent,
      [at(9), at(8), at(7)].map(({ body }) => body),
    );
  }).pipe(Effect.provide(TelemetryStore.layer.pipe(Layer.provideMerge(TestDatabase.layer)))),
);
