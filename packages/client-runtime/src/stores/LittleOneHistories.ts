// SPDX-License-Identifier: AGPL-3.0-or-later
import type { LittleOneHistory, LittleOneId } from "@j3-bots/contracts";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { Connection } from "../connection/Connection.ts";
import { Cell, type Readable } from "../Store.ts";
import { makeKeyed } from "./keyed.ts";

export interface LittleOneHistoryState {
  /**
   * `ended`: the little one ended and its history as the server saved it then
   * has arrived; nothing more changes. `not-found`: its history cannot be
   * read, as when it could not be saved as it ended.
   */
  readonly phase: "loading" | "live" | "ended" | "not-found";
  readonly stale: boolean;
  /** The history as it last arrived; null before the first. */
  readonly history: LittleOneHistory | null;
}

/** A little one's history (`work.littleOne`), while the operator has it open. */
export class LittleOneHistories extends Context.Service<
  LittleOneHistories,
  {
    readonly open: (
      id: LittleOneId,
    ) => Effect.Effect<Readable<LittleOneHistoryState>, never, Scope.Scope>;
  }
>()("@j3-bots/client-runtime/stores/LittleOneHistories") {}

export const layer = Layer.effect(
  LittleOneHistories,
  Effect.gen(function* () {
    const connection = yield* Connection;
    const scope = yield* Scope.Scope;

    const openStore = Effect.fnUntraced(function* (id: LittleOneId) {
      const state = new Cell<LittleOneHistoryState>({
        phase: "loading",
        stale: true,
        history: null,
      });
      const ended = yield* Deferred.make<void>();

      const follow = connection.eachSession((client) =>
        client["work.littleOne"]({ littleOneId: id }).pipe(
          Stream.runForEach((history) =>
            Effect.sync(() => state.set({ phase: "live", stale: false, history })),
          ),
          // The stream ends on its own only once the little one has ended.
          Effect.andThen(
            Effect.sync(() => state.set({ ...state.get(), phase: "ended", stale: false })).pipe(
              Effect.andThen(Deferred.succeed(ended, undefined)),
            ),
          ),
          Effect.ensuring(
            Effect.sync(() => {
              const current = state.get();
              if (current.phase !== "ended") state.set({ ...current, stale: true });
            }),
          ),
        ),
      );

      const run = follow.pipe(
        Effect.raceFirst(Deferred.await(ended)),
        Effect.catchTag("NotFound", () =>
          Effect.sync(() => state.set({ phase: "not-found", stale: false, history: null })),
        ),
      );
      const readable: Readable<LittleOneHistoryState> = state;
      return { value: readable, run, close: () => {} };
    });

    const stores = makeKeyed(scope, (id: LittleOneId) => id, openStore);
    return LittleOneHistories.of({ open: stores.acquire });
  }),
);
