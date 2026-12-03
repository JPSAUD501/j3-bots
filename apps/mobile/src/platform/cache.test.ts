// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { makeCacheStorage } from "./cache.ts";
import { memoryDatabase } from "./memoryStorage.ts";

describe("the app's cache", () => {
  it.effect(
    "keeps each record with its pairing and size, lists them without values, and lets them go",
    () =>
      Effect.gen(function* () {
        const cache = makeCacheStorage(memoryDatabase());
        yield* cache.write("roster", "device-a", "the roster");
        yield* cache.write("conversation:bot:1", "device-a", "old");
        yield* cache.write("conversation:bot:1", "device-a", "newer");
        yield* cache.write("conversation:bot:2", "device-b", "theirs");

        assert.deepStrictEqual(yield* cache.read("conversation:bot:1"), {
          owner: "device-a",
          value: "newer",
        });
        assert.isNull(yield* cache.read("conversation:bot:3"));
        const listed = yield* cache.list;
        assert.deepStrictEqual(
          listed
            .map(({ key, owner, size }) => ({ key, owner, size }))
            .toSorted((a, b) => a.key.localeCompare(b.key)),
          [
            { key: "conversation:bot:1", owner: "device-a", size: 5 },
            { key: "conversation:bot:2", owner: "device-b", size: 6 },
            { key: "roster", owner: "device-a", size: 10 },
          ],
        );

        yield* cache.remove(["conversation:bot:2", "roster"]);
        assert.deepStrictEqual(
          (yield* cache.list).map(({ key }) => key),
          ["conversation:bot:1"],
        );
        yield* cache.clear;
        assert.deepStrictEqual(yield* cache.list, []);
      }),
  );
});
