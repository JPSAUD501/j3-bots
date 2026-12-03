// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- the test offers an extension on a raw upgrade, as a browser does; only node:http sends one as written.
import * as NodeHttp from "node:http";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { HTTP_PATHS } from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as NetAddress from "effect/net/NetAddress";
import { ServerConfig } from "./config.ts";
import * as Listener from "./listener.ts";
import * as Ports from "./system/Ports.ts";
import { configFor } from "./testing/database.ts";

/** Every socket route upgrades and stays open, as the server's own do. */
const sockets = HttpRouter.add(
  "GET",
  "/*",
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    // The handshake is answered once the socket is read.
    const socket = yield* request.upgrade;
    return yield* Effect.scoped(
      Effect.flatMap(socket.reader, (reader) => Effect.forever(reader.pull)),
    );
  }).pipe(Effect.orElseSucceed(() => HttpServerResponse.empty())),
);

const served = Ports.serve(
  sockets,
  Listener.layer.pipe(
    Layer.provideMerge(
      Layer.effect(
        ServerConfig,
        Effect.map(Path.Path, (path) => configFor(path, "/nonexistent")),
      ),
    ),
  ),
  { logAddress: false },
).pipe(Layer.provide(Listener.unbound), Layer.provideMerge(NodeServices.layer));

/** The extensions the server answers an upgrade to `target` with, offered `permessage-deflate`. */
const negotiated = (target: string) =>
  Effect.gen(function* () {
    const { address } = yield* HttpServer.HttpServer;
    if (!NetAddress.isInetAddress(address)) return yield* Effect.die("not an IP listener");
    return yield* Effect.callback<string>((resume) => {
      const request = NodeHttp.get({
        host: "127.0.0.1",
        port: address.port,
        path: target,
        headers: {
          connection: "Upgrade",
          upgrade: "websocket",
          "sec-websocket-version": "13",
          "sec-websocket-key": Buffer.from("0123456789abcdef").toString("base64"),
          "sec-websocket-extensions": "permessage-deflate; client_max_window_bits",
        },
      });
      request.on("upgrade", (response, socket) => {
        socket.destroy();
        resume(Effect.succeed(response.headers["sec-websocket-extensions"] ?? ""));
      });
      request.on("response", (response) =>
        resume(Effect.die(`${target} answered ${response.statusCode} instead of upgrading`)),
      );
      request.on("error", (error) => resume(Effect.die(error)));
    });
  });

it.layer(served)("listener", (it) => {
  it.effect("deflates the sockets that carry JSON to a client, and no other", () =>
    Effect.gen(function* () {
      for (const target of [`${HTTP_PATHS.rpc}?ticket=t`, HTTP_PATHS.telegramMiniAppSocket]) {
        const extensions = yield* negotiated(target);
        assert.include(extensions, "permessage-deflate", target);
        // Each message deflated on its own: no window kept between messages.
        assert.include(extensions, "server_no_context_takeover", target);
      }
      for (const target of [HTTP_PATHS.browser, HTTP_PATHS.voice, `${HTTP_PATHS.rpc}/other`])
        assert.strictEqual(yield* negotiated(target), "", target);
    }),
  );
});
