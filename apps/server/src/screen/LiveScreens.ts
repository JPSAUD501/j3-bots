// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BotId, ProviderId } from "@j3-bots/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";

/** One bot on a person's screen now. */
export interface LiveScreen {
  readonly botId: BotId;
  /** Whether it is at a request, rather than waiting for one. */
  readonly working: Effect.Effect<boolean>;
  /** The AI account it runs on now. */
  readonly provider: Effect.Effect<ProviderId>;
  /** Stops what it is at and tells the app, as a Stop from another client does. */
  readonly halt: Effect.Effect<void>;
  /** Stops it and tells the app that the bot no longer exists. */
  readonly gone: Effect.Effect<void>;
}

/**
 * The bots on people's screens now (decision 0192), in memory: a screen run
 * is beside the engine, so what stops a bot and what waits for its work asks
 * here as well as in its sessions.
 */
export class LiveScreens extends Context.Service<
  LiveScreens,
  {
    /** Counts `screen` among them until the scope closes. */
    readonly add: (screen: LiveScreen) => Effect.Effect<void, never, Scope.Scope>;
    /** Stops the bot on every screen it is on. */
    readonly halt: (botId: BotId) => Effect.Effect<void>;
    /** Takes a deleted bot off every screen it is on. */
    readonly remove: (botId: BotId) => Effect.Effect<void>;
    /** The bots at a request on a screen now; on one AI account when given. */
    readonly working: (providerId: ProviderId | null) => Effect.Effect<ReadonlyArray<BotId>>;
  }
>()("@j3-bots/server/screen/LiveScreens") {}

export const layer = Layer.sync(LiveScreens, () => {
  const screens = new Set<LiveScreen>();
  const of = (botId: BotId) => [...screens].filter((screen) => screen.botId === botId);
  return LiveScreens.of({
    add: Effect.fn("LiveScreens.add")(function* (screen) {
      yield* Effect.acquireRelease(
        Effect.sync(() => screens.add(screen)),
        () => Effect.sync(() => screens.delete(screen)),
      );
    }),
    halt: Effect.fn("LiveScreens.halt")(function* (botId) {
      for (const screen of of(botId)) yield* screen.halt;
    }),
    remove: Effect.fn("LiveScreens.remove")(function* (botId) {
      for (const screen of of(botId)) yield* screen.gone;
    }),
    working: Effect.fn("LiveScreens.working")(function* (providerId) {
      const busy = yield* Effect.filter([...screens], (screen) =>
        Effect.map(
          Effect.all([screen.working, screen.provider]),
          ([works, on]) => works && (providerId === null || on === providerId),
        ),
      );
      return [...new Set(busy.map(({ botId }) => botId))];
    }),
  });
});
