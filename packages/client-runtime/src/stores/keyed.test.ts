// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Latch from "effect/Latch";
import { makeKeyed } from "./keyed.ts";

describe("makeKeyed", () => {
  it.effect("keeps a store live until a change to it ends, after its last screen closed", () =>
    Effect.gen(function* () {
      const live = new Set<string>();
      const stores = makeKeyed(
        yield* Effect.scope,
        (key: string) => key,
        (key) =>
          Effect.succeed({
            value: key,
            run: Effect.acquireUseRelease(
              Effect.sync(() => live.add(key)),
              () => Effect.never,
              () => Effect.sync(() => live.delete(key)),
            ),
            close: () => {},
          }),
      );
      const answer = yield* Latch.make(false);
      const changing = yield* Effect.scoped(
        Effect.gen(function* () {
          yield* stores.acquire("Scout");
          return yield* Effect.forkChild(
            stores.change("Scout", () => answer.await),
            { startImmediately: true },
          );
        }),
      );
      yield* Effect.yieldNow;
      assert.deepStrictEqual([...live], ["Scout"]);
      assert.isTrue(stores.saving.get());
      yield* answer.open;
      yield* Fiber.join(changing);
      assert.deepStrictEqual([...live], []);
      assert.isFalse(stores.isOpen("Scout"));
      assert.isFalse(stores.saving.get());
    }),
  );
});
