// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- NodeHttpServer takes a factory for the Node HTTP server it wraps.
import * as NodeHttp from "node:http";
import * as NodeHttps from "node:https";
import type * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { HTTP_PATHS, MAX_TEMPLATE_FILE_SIZE, SCREEN_FRAME_LENGTH } from "@j3-bots/contracts";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as HttpServer from "effect/http/HttpServer";
import * as NetAddress from "effect/net/NetAddress";
import type { ListenerStatus } from "./admin/protocol.ts";
import { ServerConfig } from "./config.ts";
import { guardConnections, isPrivateAddress } from "./system/Network.ts";
import * as Ports from "./system/Ports.ts";
import * as Tls from "./system/Tls.ts";

/**
 * `ws` takes `closeTimeout`, how long a closing socket waits for the peer's
 * close frame before it is destroyed (30 s by default). Its type definitions
 * do not name it yet.
 */
interface WebSocketOptions extends NonNullable<NodeHttpServer.Options["websocket"]> {
  readonly closeTimeout: number;
}

/**
 * On shutdown, open requests get this long to finish, and each open socket
 * this long to answer its close. Both, and the engine's own stop, fit well
 * inside the service's stop timeout (`service/unit.ts`).
 */
const HTTP_GRACE = "5 seconds";
const WEBSOCKET_CLOSE_MILLIS = 2_000;

/**
 * The largest message a client may send on any socket. A larger one closes the
 * socket (1009) before `ws` keeps more of it than this, where its default lets
 * a client make the server hold 100 MiB. Every socket upgrades through one
 * `ws` server, so one limit serves them all: the largest message is a screen
 * link's, a spoken request with a picture of the screen, in ASCII. The largest
 * RPC message is a bot template, whose file is at most
 * `MAX_TEMPLATE_FILE_SIZE`, and the media socket's frames are a few kilobytes.
 */
export const MAX_SOCKET_MESSAGE_BYTES = Math.max(SCREEN_FRAME_LENGTH, 4 * MAX_TEMPLATE_FILE_SIZE);

/**
 * The RPC sockets' messages are deflated, each on its own, when the client
 * offers `permessage-deflate` (decision 0154): a roster, a conversation's
 * snapshot or a page of history is 20 to 100 KiB of JSON and goes out at a
 * fifth of that. Messages under 1 KiB go as they are, since deflating them
 * saves less than it costs.
 */
const DEFLATE_THRESHOLD_BYTES = 1_024;

/**
 * zlib's level 3: on the conversations' own messages, half the work of its
 * default (6) for 10 % more bytes, which a Raspberry Pi feels and a phone's
 * link hardly does (docs/operations/performance.md, "Socket compression").
 */
const DEFLATE_LEVEL = 3;

/**
 * The sockets whose messages are deflated: those that carry Effect RPC's
 * JSON to a client. The others carry JPEG pictures, audio or a few small
 * frames, which deflate cannot shrink or need not.
 */
const DEFLATED_SOCKETS: ReadonlySet<string> = new Set([
  HTTP_PATHS.rpc,
  HTTP_PATHS.telegramMiniAppSocket,
]);

const websocket: WebSocketOptions = {
  closeTimeout: WEBSOCKET_CLOSE_MILLIS,
  maxPayload: MAX_SOCKET_MESSAGE_BYTES,
  perMessageDeflate: {
    threshold: DEFLATE_THRESHOLD_BYTES,
    // No window kept between messages, either way: what one message says
    // never shapes the size of the next.
    serverNoContextTakeover: true,
    clientNoContextTakeover: true,
    zlibDeflateOptions: { level: DEFLATE_LEVEL },
  },
};

/**
 * Takes the `permessage-deflate` offer off an upgrade to a socket that is not
 * deflated. `ws` decides per server, not per path, and one server upgrades
 * every socket; without an offer, it answers with none.
 */
const offerOnlyWhereItPays = (request: NodeHttp.IncomingMessage) => {
  const path = (request.url ?? "/").split("?", 1)[0] ?? "/";
  if (!DEFLATED_SOCKETS.has(path)) delete request.headers["sec-websocket-extensions"];
};

/**
 * Where the server listens for clients, as bound: what `j3-bots pair` prints
 * and a webhook's address names. The domain is built before the listener
 * binds (`Ports.serve`), so this is made beneath both and completed once the
 * listener has bound; a reader waits for it. Clients only ever reach the
 * server once it has.
 */
export class Listener extends Context.Service<Listener, Deferred.Deferred<ListenerStatus>>()(
  "@j3-bots/server/listener",
) {}

/** `Listener`, before the client listener binds. */
export const unbound = Layer.effect(Listener, Deferred.make<ListenerStatus>());

/**
 * Completes `Listener` with where the HTTP server beneath bound, served over
 * `scheme` with a certificate for `names`.
 */
const report = (scheme: ListenerStatus["scheme"], names: ReadonlyArray<string>) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const { address } = yield* HttpServer.HttpServer;
      if (!NetAddress.isInetAddress(address)) {
        return yield* Effect.die(new Error("The client listener is not on an IP address"));
      }
      yield* Deferred.succeed(yield* Listener, {
        scheme,
        address: NetAddress.formatIp(address.address),
        port: address.port,
        names,
      });
    }),
  );

/**
 * The HTTP server clients reach, reporting where it bound. When the
 * configuration serves private addresses only (`privateOnly`), every
 * connection is checked as it is accepted, over HTTP and HTTPS alike: one that
 * reached an address that is not loopback or private is closed unread. Start
 * already refused such an address; this keeps one that appears later (a new
 * interface, a lease on a modem's public network) from ever being served.
 */
export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const { host, port, tls, privateOnly, configFile } = yield* ServerConfig;
    const credentials = Option.isSome(tls)
      ? Option.some(yield* Tls.load(tls.value))
      : Option.none();
    const createServer = () => {
      const server = Option.match(credentials, {
        onNone: () => NodeHttp.createServer(),
        onSome: ({ cert, key }) => NodeHttps.createServer({ cert, key }),
      });
      if (privateOnly) guardConnections(server, isPrivateAddress);
      server.prependListener("upgrade", offerOnlyWhereItPays);
      return server;
    };
    return report(
      Option.isSome(credentials) ? "https" : "http",
      Option.match(credentials, { onNone: () => [], onSome: ({ names }) => names }),
    ).pipe(
      Layer.provideMerge(
        Ports.listen(
          createServer,
          { host, port, gracefulShutdownTimeout: HTTP_GRACE, websocket },
          { label: "the server", setting: "port", host, port },
          configFile,
        ),
      ),
    );
  }),
);
