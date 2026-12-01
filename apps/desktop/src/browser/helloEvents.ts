// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as PubSub from "effect/PubSub";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

/** A link's hello, and the events told from the moment it read the host. */
export interface HelloEvents<A> {
  /** Runs `read`, what the hello says of the host, once what `pubsub` tells from now on is kept for `events`. */
  readonly hello: <B, E, R>(read: Effect.Effect<B, E, R>) => Effect.Effect<B, E, R>;
  /** What `pubsub` told since the last hello began, then on; everything from now on without one. */
  readonly events: Stream.Stream<A>;
}

/**
 * The events a host tells over one link, none lost after its hello. The
 * server asks for them only once it has taken the hello in, which takes it
 * a while (it syncs the sign-ins and matches the tabs first): what the host
 * tells meanwhile, as a tab opening again after a restart or its page
 * arriving, waits for the server rather than going to no one. What the
 * hello already said may come again, which only tells the server what it
 * knows. Kept for as long as the link's scope lives, a hello's for as long
 * as no later hello replaces it.
 */
export const helloEvents = <A>(
  pubsub: PubSub.PubSub<A>,
): Effect.Effect<HelloEvents<A>, never, Scope.Scope> =>
  Effect.gen(function* () {
    const link = yield* Effect.scope;
    let kept: {
      readonly scope: Scope.Closeable;
      readonly subscription: PubSub.Subscription<A>;
    } | null = null;
    const drop = Effect.suspend(() => {
      const was = kept;
      kept = null;
      return was === null ? Effect.void : Scope.close(was.scope, Exit.void);
    });
    return {
      hello: (read) =>
        Effect.andThen(
          Effect.uninterruptible(
            Effect.gen(function* () {
              yield* drop;
              const scope = yield* Scope.fork(link);
              const subscription = yield* PubSub.subscribe(pubsub).pipe(Scope.provide(scope));
              kept = { scope, subscription };
            }),
          ),
          read,
        ),
      events: Stream.unwrap(
        Effect.sync(() => {
          const taken = kept;
          kept = null;
          return taken === null
            ? Stream.fromPubSub(pubsub)
            : Stream.fromSubscription(taken.subscription).pipe(
                Stream.ensuring(Scope.close(taken.scope, Exit.void)),
              );
        }),
      ),
    };
  });
