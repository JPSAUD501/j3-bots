// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";
import { Cell, type Readable } from "../Store.ts";

/**
 * A store opened for one key: its value, the work that keeps it live, and what
 * to undo on close. It is opened in a scope of its own, which closes with it.
 */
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
 *
 * `change` makes a change to what a store holds, and uses the store until the
 * change ends: a screen that lets go of it meanwhile ends neither the change
 * nor what the change is told by.
 */
export const makeKeyed = <I, V>(
  scope: Scope.Scope,
  keyOf: (input: I) => string,
  open: (input: I) => Effect.Effect<Opened<V>, never, Scope.Scope>,
  options: { readonly keep?: number } = {},
) => {
  const keep = options.keep ?? 0;
  interface Entry {
    readonly input: I;
    readonly value: V;
    readonly run: Effect.Effect<void>;
    readonly close: () => void;
    readonly scope: Scope.Closeable;
    /** Its last `run`, which is stopped while no one uses it. */
    fiber: Fiber.Fiber<void>;
    users: number;
  }
  const opened = new Map<string, Entry>();
  // The idle stores, by key, the one let go of longest ago first.
  const idle = new Map<string, Entry>();

  const closeOne = (key: string, entry: Entry) =>
    Effect.suspend(() => {
      idle.delete(key);
      opened.delete(key);
      entry.close();
      return Scope.close(entry.scope, Exit.void);
    });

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
        const held = yield* Scope.fork(scope);
        const store = yield* Scope.provide(open(input), held);
        const fiber = yield* Effect.forkIn(store.run, scope);
        opened.set(key, {
          input,
          value: store.value,
          run: store.run,
          close: store.close,
          scope: held,
          fiber,
          users: 1,
        });
        return store.value;
      }),
      () =>
        Effect.gen(function* () {
          const entry = opened.get(key);
          if (entry === undefined) return;
          entry.users -= 1;
          if (entry.users > 0) return;
          // Used again while others close, it waits for this run to end and has another by then.
          const { fiber } = entry;
          idle.set(key, entry);
          for (const [oldest, store] of idle) {
            if (idle.size <= keep) break;
            yield* closeOne(oldest, store);
          }
          yield* Fiber.interrupt(fiber);
        }),
    );
  };

  const closeIdle = Effect.suspend(() =>
    Effect.forEach([...idle], ([key, entry]) => closeOne(key, entry), { discard: true }),
  );

  const changing = new Cell(0);
  /** Whether a `change` has not ended. */
  const saving: Readable<boolean> = {
    get: () => changing.get() > 0,
    subscribe: changing.subscribe,
  };
  /** Runs `make` on the store of `input` from this step on. It goes on when the caller stops waiting. */
  const change = <A, E>(input: I, make: (value: V) => Effect.Effect<A, E>): Effect.Effect<A, E> =>
    Effect.suspend(() => {
      changing.update((count) => count + 1);
      return Effect.flatMap(acquire(input), make).pipe(
        Effect.scoped,
        Effect.ensuring(Effect.sync(() => changing.update((count) => count - 1))),
        Effect.forkIn(scope, { startImmediately: true }),
        Effect.flatMap(Fiber.join),
      );
    });

  return {
    acquire,
    isOpen: (input: I) => opened.has(keyOf(input)),
    /** The store of `input` while it is open or idle, without using it. */
    peek: (input: I): V | null => opened.get(keyOf(input))?.value ?? null,
    /** The input of a store open or idle whose value satisfies `predicate`. */
    find: (predicate: (value: V) => boolean): I | null =>
      [...opened.values()].find((entry) => predicate(entry.value))?.input ?? null,
    closeIdle,
    change,
    saving,
  };
};
