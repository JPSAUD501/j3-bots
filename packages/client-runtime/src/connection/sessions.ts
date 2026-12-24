// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as RpcClient from "effect/rpc/RpcClient";
import { RpcClientError } from "effect/rpc/RpcClientError";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import type * as Rpc from "effect/rpc/Rpc";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as Socket from "effect/socket/Socket";

// A client's RPC sockets, one at a time: what the J3 Bots socket and a Mini
// App's socket share. A supervisor of its own opens each socket and decides
// when to try again; requests wait for the open one, and run again on the
// next when theirs closes before answering.

/** Whether a request ended with its socket, not with an answer. */
export const isRpcClientError = Schema.is(RpcClientError);

/** An open socket's client, with what it was opened for and when it closes. */
interface Session<Client, Key> {
  readonly client: Client;
  readonly key: Key;
  /** Counts the sockets opened, so a request knows which one it last ran on. */
  readonly generation: number;
  readonly closed: Deferred.Deferred<void>;
}

type Slot<Client, Key> =
  | { readonly _tag: "closed" }
  | { readonly _tag: "open"; readonly session: Session<Client, Key> }
  /** No socket will open: requests fail with the error `Sessions` was made with. */
  | { readonly _tag: "ended" };

export interface Sessions<Client, Key, Ended> {
  /** Holds `client` as the open socket, until `close` or `end`. */
  readonly open: (client: Client, key: Key, closed: Deferred.Deferred<void>) => Effect.Effect<void>;
  /** No socket is open, and one will be: requests wait for it. */
  readonly close: Effect.Effect<void>;
  /** No socket will open: requests waiting and to come fail with `Ended`. */
  readonly end: Effect.Effect<void>;
  /** The first socket opened after generation `after`. */
  readonly next: (after: number) => Effect.Effect<Session<Client, Key>, Ended>;
  /**
   * Runs `use` on the open socket, waiting for one if there is none. If the
   * socket closes before `use` finishes, runs it again on the next socket, so
   * `use` must be safe to repeat: a command with a fixed command id, or a
   * read. It belongs to the key current as it starts, or, started with none,
   * to that of the first socket: it fails with `Ended` once no socket will
   * open, or a socket of another key opens.
   */
  readonly call: <A, E>(
    use: (client: Client) => Effect.Effect<A, E | RpcClientError>,
  ) => Effect.Effect<A, Exclude<E, RpcClientError> | Ended>;
  /**
   * Runs `use` on every socket from the moment it opens, interrupting it when
   * the socket closes, with the key the socket was opened for. If `use` dies,
   * it waits for the next socket. Ends only when `use` fails with an error of
   * its own.
   */
  readonly eachSession: <E>(
    use: (client: Client, key: Key) => Effect.Effect<void, E | RpcClientError>,
  ) => Effect.Effect<never, Exclude<E, RpcClientError>>;
}

/**
 * The sockets of one client. `current` is the key requests belong to as they
 * start, null while it is not known; `ended` is the error of a request no
 * socket will answer.
 */
export const makeSessions = <Client, Key, Ended>(options: {
  readonly current: () => Key | null;
  readonly ended: () => Ended;
}): Effect.Effect<Sessions<Client, Key, Ended>> =>
  Effect.gen(function* () {
    const slot = yield* SubscriptionRef.make<Slot<Client, Key>>({ _tag: "closed" });
    let generation = 0;

    const next = (after: number) =>
      SubscriptionRef.changes(slot).pipe(
        Stream.filter(
          (current) =>
            current._tag === "ended" ||
            (current._tag === "open" && current.session.generation > after),
        ),
        Stream.runHead,
        Effect.flatMap((found) =>
          Option.isSome(found) && found.value._tag === "open"
            ? Effect.succeed(found.value.session)
            : Effect.fail(options.ended()),
        ),
      );

    const call = <A, E>(
      use: (client: Client) => Effect.Effect<A, E | RpcClientError>,
    ): Effect.Effect<A, Exclude<E, RpcClientError> | Ended> => {
      const run = (
        after: number,
        bound: Key | null,
      ): Effect.Effect<A, Exclude<E, RpcClientError> | Ended> =>
        next(after).pipe(
          Effect.flatMap((session) => {
            if (bound !== null && session.key !== bound) return Effect.fail(options.ended());
            return use(session.client).pipe(
              Effect.asSome,
              Effect.catchIf(isRpcClientError, () => Effect.succeed(Option.none<A>())),
              // Closing the socket here, offline or for another key,
              // interrupts what is in flight: that is no answer either.
              Effect.catchCauseIf(Cause.hasInterruptsOnly, () => Effect.succeed(Option.none<A>())),
              // A request in flight when its socket closes may never be
              // answered: the socket's end decides, not the request's.
              Effect.raceFirst(Deferred.await(session.closed).pipe(Effect.as(Option.none<A>()))),
              Effect.flatMap((answered): Effect.Effect<A, Exclude<E, RpcClientError> | Ended> =>
                Option.isSome(answered)
                  ? Effect.succeed(answered.value)
                  : run(session.generation, session.key),
              ),
            );
          }),
        );
      return Effect.suspend(() => run(0, options.current()));
    };

    const eachSession = <E>(
      use: (client: Client, key: Key) => Effect.Effect<void, E | RpcClientError>,
    ): Effect.Effect<never, Exclude<E, RpcClientError>> =>
      SubscriptionRef.changes(slot).pipe(
        Stream.switchMap((current) =>
          current._tag === "open"
            ? Stream.fromEffect(
                use(current.session.client, current.session.key).pipe(
                  Effect.catchIf(isRpcClientError, () => Effect.void),
                  // The server fails a request alone, with a generic defect. The
                  // subscription starts again on the next socket.
                  Effect.catchDefect((defect) =>
                    Effect.logWarning(
                      "A subscription failed; it resumes on the next socket",
                      defect,
                    ),
                  ),
                ),
              )
            : Stream.empty,
        ),
        Stream.runDrain,
        Effect.andThen(Effect.never),
      );

    return {
      open: (client, key, closed) =>
        Effect.suspend(() => {
          generation += 1;
          return SubscriptionRef.set(slot, {
            _tag: "open",
            session: { client, key, generation, closed },
          });
        }),
      close: SubscriptionRef.set(slot, { _tag: "closed" }),
      end: SubscriptionRef.set(slot, { _tag: "ended" }),
      next,
      call,
      eachSession,
    };
  });

/** How a socket is opened and watched. */
export interface SocketTimings {
  /** How long a socket may take to open. */
  readonly openTimeout: Duration.Duration;
  /** How long a socket may go without answering a ping. */
  readonly pingTimeout: Duration.Duration;
}

/**
 * An RPC client for `group` on a new socket at `url`, once it opens: with
 * the deferred that completes when it closes. None when it never opened. The
 * socket is the scope's: it closes with it.
 */
export const connectRpcSocket = <Rpcs extends Rpc.Any>(
  group: RpcGroup.RpcGroup<Rpcs>,
  url: string,
  timings: SocketTimings,
  makeWebSocket: Socket.WebSocketConstructor["Service"],
): Effect.Effect<
  Option.Option<{
    readonly client: RpcClient.RpcClient<Rpcs, RpcClientError>;
    readonly closed: Deferred.Deferred<void>;
  }>,
  never,
  Scope.Scope
> =>
  Effect.gen(function* () {
    const opened = yield* Deferred.make<void>();
    const closed = yield* Deferred.make<void>();
    const hooks = RpcClient.ConnectionHooks.of({
      onConnect: Deferred.succeed(opened, void 0).pipe(Effect.asVoid),
      onDisconnect: Deferred.succeed(closed, void 0).pipe(Effect.asVoid),
    });
    const socket = yield* Socket.makeWebSocket(url, { openTimeout: timings.openTimeout }).pipe(
      Effect.provideService(Socket.WebSocketConstructor, makeWebSocket),
    );
    const protocol = yield* RpcClient.makeProtocolSocket({
      // One socket per attempt: the supervisor decides when to try again,
      // with a fresh ticket.
      retryTransientErrors: false,
      retryPolicy: Schedule.recurs(0),
      pingTimeout: timings.pingTimeout,
    }).pipe(
      Effect.provideService(Socket.Socket, socket),
      Effect.provideService(RpcClient.ConnectionHooks, hooks),
      Effect.provide(RpcSerialization.layerJson),
    );
    const client = yield* RpcClient.make(group).pipe(
      Effect.provideService(RpcClient.Protocol, protocol),
    );
    const didOpen = yield* Deferred.await(opened).pipe(
      Effect.as(true),
      Effect.raceFirst(Deferred.await(closed).pipe(Effect.as(false))),
    );
    return didOpen ? Option.some({ client, closed }) : Option.none();
  });
