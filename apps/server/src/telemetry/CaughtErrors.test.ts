// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as CaughtErrors from "./CaughtErrors.ts";
import { OwnCode } from "./OwnCode.ts";

const own = Layer.succeed(
  OwnCode,
  OwnCode.of({ errorTypes: new Set(["TypeError", "RangeError"]), bundles: null }),
);

it.effect("reports a defect logged as an error, and nothing that was expected", () =>
  Effect.gen(function* () {
    const { reports } = yield* CaughtErrors.CaughtErrors;
    yield* Effect.logError("A send was refused", Cause.fail(new RangeError("too long")));
    yield* Effect.logWarning("It is tried again", Cause.die(new RangeError("too long")));
    yield* Effect.logError("A handler failed", Cause.die(new TypeError("Marina's diary")));
    const [first] = yield* reports.pipe(Stream.take(1), Stream.runCollect);
    assert.deepStrictEqual<unknown>(first?.properties.errors, [{ type: "TypeError", frames: [] }]);
  }).pipe(Effect.provide(CaughtErrors.layer.pipe(Layer.provide(own)))),
);
