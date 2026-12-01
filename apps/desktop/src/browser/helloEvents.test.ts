// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";
import { helloEvents } from "./helloEvents.ts";

/** The first `n` events the server reads from `events`. */
const first = (events: Stream.Stream<string>, n: number) =>
  Stream.runCollect(Stream.take(events, n));

describe("helloEvents", () => {
  it.effect(
    "keeps what the host tells while the server takes its hello in, for the events it asks for after",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const told = yield* PubSub.unbounded<string>();
          const link = yield* helloEvents(told);
          // The hello reads the tabs: one, as the restored tabs are still opening.
          const hello = yield* link.hello(Effect.succeed(["one"]));
          assert.deepStrictEqual(hello, ["one"]);
          // The server syncs and matches meanwhile; the next tab opens, and the first one's page arrives.
          yield* PubSub.publish(told, "opened two");
          yield* PubSub.publish(told, "one at its page");
          assert.deepStrictEqual(yield* first(link.events, 2), ["opened two", "one at its page"]);
        }),
      ),
  );

  it.effect("keeps from the latest hello alone, which says what came before it", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const told = yield* PubSub.unbounded<string>();
        const link = yield* helloEvents(told);
        yield* link.hello(Effect.void);
        yield* PubSub.publish(told, "before the second hello");
        yield* link.hello(Effect.void);
        yield* PubSub.publish(told, "after it");
        assert.deepStrictEqual(yield* first(link.events, 1), ["after it"]);
      }),
    ),
  );
});
