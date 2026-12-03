// SPDX-License-Identifier: AGPL-3.0-or-later
import { CacheStorage, type CachedRecordInfo, LocalStorageError } from "@j3-bots/client-runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Idb from "./idb";

// The cache in IndexedDB's `j3-bots-cache` database, which only pages of this
// origin can open: the value of each record in `cache`, and under the same
// key in `cacheIndex` the pairing that wrote it, its size and when, written
// in the same transaction, so `list` reads every record without its value.

const Info = Schema.fromJsonString(
  Schema.Struct({ owner: Schema.String, size: Schema.Number, savedAt: Schema.Number }),
);
const decodeInfo = Schema.decodeUnknownOption(Info);
const encodeInfo = Schema.encodeSync(Info);

const failed = (operation: LocalStorageError["operation"]) => () =>
  new LocalStorageError({ operation });

export const cacheStorage = Layer.succeed(
  CacheStorage,
  CacheStorage.of({
    read: Effect.fn("CacheStorage.read")((key: string) =>
      Effect.tryPromise({
        try: () =>
          Idb.getEach([
            { store: "cacheIndex", key },
            { store: "cache", key },
          ]),
        catch: failed("read"),
      }).pipe(
        Effect.map(([info, value]) => {
          const owner = decodeInfo(info);
          return Option.isSome(owner) && typeof value === "string"
            ? { owner: owner.value.owner, value }
            : null;
        }),
      ),
    ),
    write: Effect.fn("CacheStorage.write")(function* (key: string, owner: string, value: string) {
      const savedAt = yield* Clock.currentTimeMillis;
      yield* Effect.tryPromise({
        try: () =>
          Idb.commit([
            { store: "cache", key, value },
            { store: "cacheIndex", key, value: encodeInfo({ owner, size: value.length, savedAt }) },
          ]),
        catch: failed("write"),
      });
    }),
    list: Effect.tryPromise({
      try: () => Idb.getAll("cacheIndex"),
      catch: failed("read"),
    }).pipe(
      Effect.map((index) =>
        [...index].map(([key, stored]): CachedRecordInfo => {
          const info = decodeInfo(stored);
          // An entry that does not read belongs to no pairing, so it goes.
          return Option.isSome(info)
            ? { key, ...info.value }
            : { key, owner: "", size: 0, savedAt: 0 };
        }),
      ),
    ),
    remove: Effect.fn("CacheStorage.remove")((keys: ReadonlyArray<string>) =>
      Effect.tryPromise({
        try: () =>
          Idb.commit(
            keys.flatMap((key) => [
              { store: "cache" as const, key, value: null },
              { store: "cacheIndex" as const, key, value: null },
            ]),
          ),
        catch: failed("remove"),
      }).pipe(Effect.asVoid),
    ),
    clear: Effect.tryPromise({
      try: () => Idb.clearEach(["cache", "cacheIndex"]),
      catch: failed("remove"),
    }),
  }),
);
