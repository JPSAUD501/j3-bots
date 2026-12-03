// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- The test runs a real HTTP server for the platform's fetch to reach.
import * as NodeHttp from "node:http";
import { DeviceId, DeviceToken, HTTP_PATHS, PROTOCOL_VERSION } from "@j3-bots/contracts";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Socket from "effect/socket/Socket";
import {
  alwaysForeground,
  CredentialStore,
  type DeviceCredential,
  Network,
  ServerAddress,
} from "../ports.ts";
import { waitFor } from "../Store.ts";
import * as Connection from "./Connection.ts";

/**
 * A server of another protocol whose ticket route refuses the device. It
 * holds its answer to `GET /api/server` until a ticket is asked for: a
 * client that asks for one only after that answer never gets it.
 */
const serve = Effect.acquireRelease(
  Effect.callback<NodeHttp.Server>((resume) => {
    let ticketAsked = false;
    let answerInfo: (() => void) | null = null;
    const server = NodeHttp.createServer((request, response) => {
      request.resume();
      if (request.url === HTTP_PATHS.socketTicket) {
        ticketAsked = true;
        answerInfo?.();
        response.writeHead(401, { "content-type": "application/json" });
        response.end(JSON.stringify({ _tag: "NotAuthenticated" }));
        return;
      }
      const answer = () => {
        answerInfo = null;
        response.writeHead(200, { "content-type": "application/json" });
        response.end(
          JSON.stringify({
            protocolVersion: PROTOCOL_VERSION + 1,
            version: "99.0.0",
            startedAt: "1970-01-01T00:00:00.000Z",
            updateApi: 1,
          }),
        );
      };
      if (ticketAsked) return answer();
      answerInfo = answer;
    });
    server.listen({ host: "127.0.0.1", port: 0 }, () => resume(Effect.succeed(server)));
  }),
  (server) =>
    Effect.callback<void>((resume) => {
      server.closeAllConnections();
      server.close(() => resume(Effect.void));
    }),
);

const paired: DeviceCredential = {
  deviceId: DeviceId.make("device-1"),
  token: Redacted.make(DeviceToken.make("t".repeat(32))),
};

/** Storage that holds `paired` until something clears it. */
const memoryStore = () => {
  let stored = Option.some(paired);
  return CredentialStore.of({
    load: Effect.sync(() => stored),
    save: (credential) => Effect.sync(() => void (stored = Option.some(credential))),
    clear: () => Effect.sync(() => (stored = Option.none())),
    refusedPairing: Effect.succeedNone,
    changes: Stream.never,
  });
};

it.effect(
  "asks for the socket's ticket while it checks the server, and still says the server is of another protocol",
  () =>
    Effect.gen(function* () {
      const server = yield* serve;
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      const store = memoryStore();
      const services = Layer.mergeAll(
        Layer.succeed(ServerAddress, { origin: new URL(`http://127.0.0.1:${port}`) }),
        Layer.succeed(CredentialStore, store),
        Layer.succeed(
          Network,
          Network.of({ status: Effect.succeed("online"), changes: Stream.never }),
        ),
        alwaysForeground,
        FetchHttpClient.layer,
        Socket.layerWebSocketConstructorGlobal,
      );
      yield* Effect.gen(function* () {
        const connection = yield* Connection.Connection;
        const state = yield* waitFor(
          connection.state,
          (current) => current._tag === "incompatible",
        );
        assert.deepStrictEqual(state, {
          _tag: "incompatible",
          serverProtocol: PROTOCOL_VERSION + 1,
          serverVersion: "99.0.0",
        });
        // The ticket's refusal, from a server this client cannot speak to, does not unpair it.
        assert.isTrue(Option.isSome(yield* store.load));
      }).pipe(Effect.provide(Connection.layer.pipe(Layer.provide(services))));
    }),
);
