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
  OwnCode.of({
    errorTypes: new Set(["TypeError", "RangeError"]),
    bundles: null,
    webFiles: new Set(),
    desktopBundles: new Set(),
    androidClasses: new Set(),
  }),
);

it.effect("reports a defect logged as an error, or kept out of the log, and no other failure", () =>
  Effect.gen(function* () {
    const { reports } = yield* CaughtErrors.CaughtErrors;
    yield* Effect.logError("A send was refused", Cause.fail(new RangeError("too long")));
    yield* Effect.logWarning("It is tried again", Cause.die(new RangeError("too long")));
    yield* Effect.logError("A handler failed", Cause.die(new TypeError("Marina's diary")));
    yield* CaughtErrors.report(Cause.die(new RangeError("Marina's diary")));
    const told = yield* reports.pipe(Stream.take(2), Stream.runCollect);
    assert.deepStrictEqual<unknown>(
      told.map((each) => each.properties.errors),
      [[{ type: "TypeError", frames: [] }], [{ type: "RangeError", frames: [] }]],
    );
  }).pipe(Effect.provide(CaughtErrors.layer.pipe(Layer.provide(own)))),
);
