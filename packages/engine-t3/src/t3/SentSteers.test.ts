// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { EngineIndeterminate } from "../errors.ts";
import { IdempotencyKey, SessionId } from "../ids.ts";
import { makeSentSteers } from "./SentSteers.ts";

const session = SessionId.make("session-1");
const key = IdempotencyKey.make("steer-1");
const knowsNothing = () => false;

/** A send's answer: applied, refused, or lost on the way. */
type Answer = "applied" | "rejected";

const setUp = Effect.gen(function* () {
  const steers = yield* makeSentSteers("1 minute");
  let told = 0;
  const steer = <E>(send: Effect.Effect<Answer, E>) =>
    steers.steer({
      sessionId: session,
      key,
      target: "run-1",
      send,
      refused: (answer) => answer === "rejected",
      told: Effect.sync(() => {
        told += 1;
      }),
    });
  const held = (knows: (key: IdempotencyKey) => boolean = knowsNothing) => [
    ...steers.held(session, knows),
  ];
  return { steers, steer, held, told: () => told };
});

describe("SentSteers", () => {
  it.effect("holds the run's end while the steer is on its way", () =>
    Effect.gen(function* () {
      const { steer, held } = yield* setUp;
      const reply = yield* Deferred.make<Answer>();
      const fiber = yield* Effect.forkChild(steer(Deferred.await(reply)));
      yield* Effect.yieldNow;
      assert.deepStrictEqual(held(), ["run-1"]);
      yield* Deferred.succeed(reply, "applied");
      yield* Fiber.join(fiber);
    }).pipe(Effect.scoped),
  );

  it.effect("lets the end go for a stream once its record shows the steer", () =>
    Effect.gen(function* () {
      const { steer, held, told } = yield* setUp;
      yield* steer(Effect.succeed<Answer>("applied"));
      assert.deepStrictEqual(held(), ["run-1"]);
      assert.deepStrictEqual(
        held((sent) => sent === key),
        [],
      );
      assert.strictEqual(told(), 1);
    }).pipe(Effect.scoped),
  );

  it.effect("lets the end go at once when the engine refused the steer", () =>
    Effect.gen(function* () {
      const { steer, held, told } = yield* setUp;
      yield* steer(Effect.succeed<Answer>("rejected"));
      assert.deepStrictEqual(held(), []);
      assert.strictEqual(told(), 1);
    }).pipe(Effect.scoped),
  );

  it.effect("keeps the hold when the reply was lost, until its expiry", () =>
    Effect.gen(function* () {
      const { steer, held, told } = yield* setUp;
      yield* steer(Effect.fail(new EngineIndeterminate())).pipe(Effect.flip);
      // The engine may have applied it: a stream that shows nothing of it holds on.
      assert.deepStrictEqual(held(), ["run-1"]);
      yield* TestClock.adjust("59 seconds");
      assert.deepStrictEqual(held(), ["run-1"]);
      yield* TestClock.adjust("1 second");
      assert.deepStrictEqual(held(), []);
      assert.strictEqual(told(), 2);
    }).pipe(Effect.scoped),
  );

  it.effect("keeps the hold when the send was given up on, until its expiry", () =>
    Effect.gen(function* () {
      const { steer, held } = yield* setUp;
      const fiber = yield* Effect.forkChild(steer(Effect.never));
      yield* Effect.yieldNow;
      yield* Fiber.interrupt(fiber);
      assert.deepStrictEqual(held(), ["run-1"]);
      yield* TestClock.adjust("1 minute");
      assert.deepStrictEqual(held(), []);
    }).pipe(Effect.scoped),
  );

  it.effect("holds nothing of a forgotten session", () =>
    Effect.gen(function* () {
      const { steers, steer, held } = yield* setUp;
      yield* steer(Effect.succeed<Answer>("applied"));
      steers.forget(session);
      assert.deepStrictEqual(held(), []);
    }).pipe(Effect.scoped),
  );
});
