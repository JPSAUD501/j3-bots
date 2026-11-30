// SPDX-License-Identifier: AGPL-3.0-or-later
import { BrowserHostRpcs, BrowserLinkRpcs } from "@j3-bots/contracts";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";
import * as NetAddress from "effect/net/NetAddress";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as RpcServer from "effect/rpc/RpcServer";
import * as Socket from "effect/socket/Socket";
import * as SocketServer from "effect/socket/SocketServer";
import {
  type LinkHost,
  type LinkHostClient,
  linkHostHandlers,
  remoteLinkHost,
} from "./LinkHost.ts";
import {
  type PageHost,
  type PageHostClient,
  pageHostHandlers,
  remotePageHost,
} from "./PageHost.ts";

// The page host protocol over one WebSocket (decision 0110), and the sign-in
// link protocol the same way (decision 0141). The desktop app dials the
// server (`HTTP_PATHS.browserHost`, `HTTP_PATHS.browserLink`) and answers
// `BrowserHostRpcs` or `BrowserLinkRpcs` on that socket; the server, which
// accepted it, is the caller. Both ends speak Effect RPC's JSON
// serialization, one message per frame.

/**
 * The server pings a host this often, and a host that hears nothing from
 * the server for `HOST_SOCKET_SILENCE` takes the socket for dropped.
 */
export const HOST_SOCKET_PING = Duration.seconds(15);
export const HOST_SOCKET_SILENCE = Duration.seconds(45);

/** Why a host's link to the server ended. */
export type HostSocketEnd = "closed" | "silent";

/** `socket`, with `heard` run for every batch read from it. */
const tapped = (socket: Socket.Socket, heard: Effect.Effect<void>): Socket.Socket =>
  Socket.make({
    reader: Effect.map(socket.reader, (reader) => ({
      ...reader,
      pull: Effect.tap(reader.pull, () => heard),
    })),
    writer: socket.writer,
  });

/** Runs an RPC server on `protocol` until interrupted: the group and handlers are the caller's. */
type ServeOn = (
  protocol: Layer.Layer<RpcServer.Protocol>,
) => Effect.Effect<never, never, Scope.Scope>;

/**
 * Answers the server's calls on `socket`, which the host dialed, with the
 * RPC server `serve` runs, until the socket closes or the server falls
 * silent for `silence`. Ends with why; the caller dials again.
 */
const serveOnSocket = (
  serve: ServeOn,
  socket: Socket.Socket,
  options: { readonly silence?: Duration.Input | undefined },
): Effect.Effect<HostSocketEnd> =>
  Effect.gen(function* () {
    const silence = Duration.toMillis(options.silence ?? HOST_SOCKET_SILENCE);
    const ended = yield* Deferred.make<HostSocketEnd>();
    let lastHeard = yield* Clock.currentTimeMillis;
    const heard = Effect.flatMap(Clock.currentTimeMillis, (now) =>
      Effect.sync(() => {
        lastHeard = now;
      }),
    );
    // A socket server that has exactly one client: the socket the host dialed.
    const one = SocketServer.SocketServer.of({
      address: NetAddress.inetAddressFromIpStringUnsafe("127.0.0.1", 0),
      run: Effect.fn("serveOnSocket.run")(function* (handler) {
        yield* Effect.ignore(handler(tapped(socket, heard)));
        yield* Deferred.succeed(ended, "closed");
        return yield* Effect.never;
      }),
    });
    const watchdog = Effect.gen(function* () {
      while (true) {
        yield* Effect.sleep(Duration.millis(Math.max(1_000, silence / 3)));
        const now = yield* Clock.currentTimeMillis;
        if (now - lastHeard > silence) return yield* Deferred.succeed(ended, "silent");
      }
    });
    const protocol = RpcServer.layerProtocolSocketServer.pipe(
      Layer.provide(Layer.succeed(SocketServer.SocketServer, one)),
      Layer.provide(Layer.succeed(RpcSerialization.RpcSerialization, RpcSerialization.json)),
    );
    yield* Effect.forkScoped(serve(protocol));
    yield* Effect.forkScoped(watchdog);
    return yield* Deferred.await(ended);
  }).pipe(Effect.scoped);

/**
 * Answers the server's calls on `socket`, which the host dialed, with `host`,
 * until the socket closes or the server falls silent for `silence`. Ends
 * with why; the caller dials again.
 */
export const serveHostOnSocket = (
  host: PageHost,
  socket: Socket.Socket,
  options: { readonly silence?: Duration.Input | undefined } = {},
): Effect.Effect<HostSocketEnd> =>
  serveOnSocket(
    (protocol) =>
      RpcServer.make(BrowserHostRpcs, { disableFatalDefects: true }).pipe(
        Effect.provide(Layer.merge(pageHostHandlers(host), protocol)),
      ),
    socket,
    options,
  );

/** Answers the server's calls on `socket` for the linked browser `link`, as `serveHostOnSocket` does. */
export const serveLinkOnSocket = (
  link: LinkHost,
  socket: Socket.Socket,
  options: { readonly silence?: Duration.Input | undefined } = {},
): Effect.Effect<HostSocketEnd> =>
  serveOnSocket(
    (protocol) =>
      RpcServer.make(BrowserLinkRpcs, { disableFatalDefects: true }).pipe(
        Effect.provide(Layer.merge(linkHostHandlers(link), protocol)),
      ),
    socket,
    options,
  );

/**
 * The client side of `socket`, which the server accepted, pinging it every
 * `HOST_SOCKET_PING`. Built in the caller's scope, which the protocol and
 * the client made on it live as long as.
 */
const clientProtocolOnSocket = (socket: Socket.Socket) =>
  RpcClient.makeProtocolSocket({
    pingInterval: HOST_SOCKET_PING,
    pingTimeout: HOST_SOCKET_SILENCE,
  }).pipe(
    Effect.provideService(Socket.Socket, socket),
    Effect.provideService(RpcSerialization.RpcSerialization, RpcSerialization.json),
  );

/**
 * The host at the other end of `socket`, which the server accepted, for as
 * long as the scope lives. The server pings it every `HOST_SOCKET_PING`; a
 * call the socket loses fails as `closed`.
 */
export const pageHostOnSocket = (
  socket: Socket.Socket,
): Effect.Effect<
  { readonly host: PageHost; readonly client: PageHostClient },
  never,
  Scope.Scope
> =>
  Effect.gen(function* () {
    const protocol = yield* clientProtocolOnSocket(socket);
    const client = yield* RpcClient.make(BrowserHostRpcs).pipe(
      Effect.provideService(RpcClient.Protocol, protocol),
    );
    return { host: remotePageHost(client), client };
  });

/** The linked browser at the other end of `socket`, as `pageHostOnSocket` gives a host. */
export const linkHostOnSocket = (
  socket: Socket.Socket,
): Effect.Effect<
  { readonly link: LinkHost; readonly client: LinkHostClient },
  never,
  Scope.Scope
> =>
  Effect.gen(function* () {
    const protocol = yield* clientProtocolOnSocket(socket);
    const client = yield* RpcClient.make(BrowserLinkRpcs).pipe(
      Effect.provideService(RpcClient.Protocol, protocol),
    );
    return { link: remoteLinkHost(client), client };
  });
