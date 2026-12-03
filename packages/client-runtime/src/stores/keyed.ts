// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import type * as Scope from "effect/Scope";

/** A store opened for one key: its value, the work that keeps it live, and what to undo on close. */
export interface Opened<V> {
  readonly value: V;
  readonly run: Effect.Effect<void>;
  readonly close: () => void;
}

/**
 * Stores opened on first use and closed when their last user lets go, so two
 * screens showing one conversation share one subscription.
 *
 * Given `keep`, the last `keep` stores let go of stay open, without their
 * `run`, the most recently used first: one used again starts its `run` again
 * from what it holds, and the one used longest ago closes when another is
 * let go of past that number. `closeIdle` closes every store no one uses.
 * `peek` reads a store that is open or idle without using it.
 */
export const makeKeyed = <I, V>(
  scope: Scope.Scope,
  keyOf: (input: I) => string,
  open: (input: I) => Effect.Effect<Opened<V>>,
  options: { readonly keep?: number } = {},
) => {
  const keep = options.keep ?? 0;
  interface Entry {
    readonly value: V;
    readonly run: Effect.Effect<void>;
    readonly close: () => void;
    /** Its last `run`, which is stopped while no one uses it. */
    fiber: Fiber.Fiber<void>;
    users: number;
  }
  const opened = new Map<string, Entry>();
  // The idle stores, by key, the one let go of longest ago first.
  const idle = new Map<string, Entry>();

  const closeOne = (key: string, entry: Entry) => {
    idle.delete(key);
    opened.delete(key);
    entry.close();
  };

  const acquire = (input: I): Effect.Effect<V, never, Scope.Scope> => {
    const key = keyOf(input);
    return Effect.acquireRelease(
      Effect.gen(function* () {
        const existing = opened.get(key);
        if (existing !== undefined) {
          existing.users += 1;
          if (idle.delete(key)) {
            // It starts again once the run it was let go of with has ended.
            existing.fiber = yield* Effect.forkIn(
              Fiber.await(existing.fiber).pipe(Effect.andThen(existing.run)),
              scope,
            );
          }
          return existing.value;
        }
        const store = yield* open(input);
        const fiber = yield* Effect.forkIn(store.run, scope);
        opened.set(key, {
          value: store.value,
          run: store.run,
          close: store.close,
          fiber,
          users: 1,
        });
        return store.value;
      }),
      () =>
        Effect.suspend(() => {
          const entry = opened.get(key);
          if (entry === undefined) return Effect.void;
          entry.users -= 1;
          if (entry.users > 0) return Effect.void;
          if (keep === 0) closeOne(key, entry);
          else {
            idle.set(key, entry);
            for (const [oldest, store] of idle) {
              if (idle.size <= keep) break;
              closeOne(oldest, store);
            }
          }
          return Fiber.interrupt(entry.fiber);
        }),
    );
  };

  const closeIdle = () => {
    for (const [key, entry] of [...idle]) closeOne(key, entry);
  };

  return {
    acquire,
    isOpen: (input: I) => opened.has(keyOf(input)),
    /** The store of `input` while it is open or idle, without using it. */
    peek: (input: I): V | null => opened.get(keyOf(input))?.value ?? null,
    closeIdle,
  };
};
