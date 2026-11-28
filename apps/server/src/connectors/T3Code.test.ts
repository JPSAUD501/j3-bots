// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- A fake T3 Code for tests, on Node's own HTTP server on loopback.
import * as NodeHttp from "node:http";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  CommandId,
  type Connector,
  ConnectorId,
  ConnectorOrigin,
  DeviceId,
} from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";
import * as Domain from "../domain.ts";
import * as TestDomain from "../testing/domain.ts";
import { Connectors } from "./Connectors.ts";
import * as ConnectorAuth from "./oauth/ConnectorAuth.ts";
import * as Endpoints from "./oauth/endpoints.ts";
import { T3Code, T3CodeReach } from "./T3Code.ts";

// The person's own T3 Code, faked on loopback: its descriptor, and an MCP
// endpoint that signs outside clients in with OAuth, as T3 Code's does
// (dynamic registration, PKCE). Never the T3 Code running on the machine:
// the home is a temporary folder, and its default port one nothing listens on.

const ID = ConnectorId.make("conn_t3codeconnector00");
const AGAIN = ConnectorId.make("conn_t3codeconnector01");
const LAPTOP = DeviceId.make("device-laptop");

interface FakeT3Code {
  readonly origin: string;
  readonly port: number;
  /** Each request it was sent, as `METHOD /path`. */
  readonly asked: ReadonlyArray<string>;
}

const fakeT3Code = (version: string, environmentId = "env-person") =>
  Effect.acquireRelease(
    Effect.callback<{ readonly fake: FakeT3Code; readonly server: NodeHttp.Server }>((resume) => {
      const asked: Array<string> = [];
      let origin = "";
      const json = (response: NodeHttp.ServerResponse, status: number, body: unknown) => {
        response.writeHead(status, { "content-type": "application/json" });
        response.end(JSON.stringify(body));
      };
      const server = NodeHttp.createServer((request, response) => {
        const path = new URL(request.url ?? "/", origin).pathname;
        asked.push(`${request.method} ${path}`);
        let body = "";
        request.on("data", (chunk: Buffer) => (body += chunk.toString()));
        request.on("end", () => {
          if (path === "/.well-known/t3/environment") {
            return json(response, 200, {
              environmentId,
              label: "Studio",
              platform: { os: "linux", arch: "x64" },
              serverVersion: version,
              capabilities: { repositoryIdentity: true },
            });
          }
          if (path === "/mcp") {
            response.writeHead(401, {
              "www-authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"`,
            });
            return response.end();
          }
          if (path === "/.well-known/oauth-protected-resource/mcp") {
            return json(response, 200, {
              resource: `${origin}/mcp`,
              authorization_servers: [origin],
            });
          }
          if (path === "/.well-known/oauth-authorization-server") {
            return json(response, 200, {
              issuer: origin,
              authorization_endpoint: `${origin}/oauth/mcp/authorize`,
              token_endpoint: `${origin}/oauth/mcp/token`,
              registration_endpoint: `${origin}/oauth/mcp/register`,
              revocation_endpoint: `${origin}/oauth/mcp/revoke`,
              response_types_supported: ["code"],
              grant_types_supported: ["authorization_code"],
              code_challenge_methods_supported: ["S256"],
              token_endpoint_auth_methods_supported: ["none"],
            });
          }
          if (path === "/oauth/mcp/register" && request.method === "POST") {
            const sent: unknown = JSON.parse(body);
            return json(response, 201, {
              ...(typeof sent === "object" && sent !== null ? sent : {}),
              client_id: "j3-bots-client",
              token_endpoint_auth_method: "none",
            });
          }
          if (path === "/oauth/mcp/token" && request.method === "POST") {
            // T3 Code gives outside clients no refresh token.
            return json(response, 200, {
              access_token: "t3-access",
              token_type: "Bearer",
              expires_in: 2_592_000,
            });
          }
          if (path === "/oauth/mcp/revoke" && request.method === "POST") {
            response.writeHead(200);
            return response.end();
          }
          response.writeHead(404);
          response.end();
        });
      });
      server.listen(0, "127.0.0.1", () => {
        const port = portOf(server);
        origin = `http://127.0.0.1:${port}`;
        resume(Effect.succeed({ fake: { origin, port, asked }, server }));
      });
    }),
    ({ server }) =>
      Effect.callback<void>((resume) => {
        server.close(() => resume(Effect.void));
      }),
  ).pipe(Effect.map(({ fake }) => fake));

const portOf = (server: NodeHttp.Server): number => {
  const address = server.address();
  return address !== null && typeof address === "object" ? address.port : 0;
};

/** A port nothing listens on: one the system gave, then let go of. */
const closedPort = Effect.callback<number>((resume) => {
  const server = NodeHttp.createServer();
  server.listen(0, "127.0.0.1", () => {
    const port = portOf(server);
    server.close(() => resume(Effect.succeed(port)));
  });
});

/**
 * The whole domain, with sign-ins over the network as in production, and the
 * person's T3 Code looked for in `home`, else at `defaultPort`.
 */
const domainFor = (home: string, defaultPort: number) =>
  Domain.layer.pipe(
    Layer.provide(Endpoints.layer),
    Layer.provide(
      Layer.succeed(T3CodeReach, {
        ...T3CodeReach.defaultValue(),
        home: Option.some(home),
        defaultPort,
      }),
    ),
    Layer.provideMerge(TestDomain.machine),
  );

/** A T3 Code home whose runtime file names `port`; none when `port` is null. */
const homeNaming = Effect.fn(function* (port: number | null) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* fs.makeTempDirectoryScoped();
  if (port !== null) {
    yield* fs.makeDirectory(path.join(home, "userdata"));
    yield* fs.writeFileString(
      path.join(home, "userdata", "server-runtime.json"),
      JSON.stringify({ version: 1, pid: 4242, port, origin: `http://127.0.0.1:${port}` }),
    );
  }
  return home;
});

/** The connectors a client sees first, with the loopback ones or without. */
const firstSeen = (withLoopback: boolean) =>
  Effect.gen(function* () {
    const connectors = yield* Connectors;
    const first = yield* connectors.subscribe({ withLoopback }).pipe(Stream.runHead);
    return Option.match(first, {
      onNone: (): ReadonlyArray<Connector> => [],
      onSome: (event) => (event._tag === "snapshot" ? event.connectors : event.upsert),
    });
  });

/** Runs `test` against a domain whose person's T3 Code is `fake`, found through its runtime file. */
const withT3Code = <A, E, R>(version: string, test: (fake: FakeT3Code) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fake = yield* fakeT3Code(version);
    const home = yield* homeNaming(fake.port);
    const nothing = yield* closedPort;
    return yield* test(fake).pipe(Effect.provide(domainFor(home, nothing)));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

/** Each test talks to a fake T3 Code over a socket. */
const SLOW = 20_000;

describe("T3Code", () => {
  it.live(
    "finds the person's T3 Code where its runtime file says, and connects it as a loopback connector",
    () =>
      withT3Code("0.1.14", (fake) =>
        Effect.gen(function* () {
          const t3Code = yield* T3Code;
          assert.deepStrictEqual(yield* t3Code.find, {
            _tag: "found",
            version: "0.1.14",
            label: "Studio",
          });

          const connected = yield* t3Code.connect({ id: ID, target: { _tag: "here" } });
          assert.strictEqual(connected._tag, "connected");
          if (connected._tag !== "connected") return;
          const { connector } = connected;
          assert.strictEqual(connector.id, ID);
          assert.strictEqual(connector.t3Code, true);
          assert.deepStrictEqual(connector.transport, {
            _tag: "remote",
            origin: ConnectorOrigin.make(fake.origin),
          });
          assert.strictEqual(connector.signIn, "oauth");
          assert.deepStrictEqual(connector.status, {
            _tag: "needs-sign-in",
            reason: "not-signed-in",
          });

          // The same T3 Code, connected again, is the one already there.
          const again = yield* t3Code.connect({ id: AGAIN, target: { _tag: "here" } });
          assert.strictEqual(again._tag === "connected" ? again.connector.id : null, ID);
        }),
      ),
    SLOW,
  );

  it.live(
    "signs in at T3 Code's own loopback origin",
    () =>
      withT3Code("0.1.14", (fake) =>
        Effect.gen(function* () {
          const t3Code = yield* T3Code;
          yield* t3Code.connect({ id: ID, target: { _tag: "here" } });
          const auth = yield* ConnectorAuth.ConnectorAuth;
          const { authorizationUrl } = yield* auth.begin({
            connectorId: ID,
            deviceId: LAPTOP,
            redirect: { _tag: "paste" },
          });
          const url = new URL(authorizationUrl);
          assert.strictEqual(url.origin + url.pathname, `${fake.origin}/oauth/mcp/authorize`);
          assert.strictEqual(url.searchParams.get("client_id"), "j3-bots-client");
          assert.strictEqual(url.searchParams.get("resource"), `${fake.origin}/mcp`);
          assert.include(fake.asked, "POST /oauth/mcp/register");
        }),
      ),
    SLOW,
  );

  it.live(
    "revokes T3 Code's approval at its own loopback origin when the person disconnects",
    () =>
      withT3Code("0.1.14", (fake) =>
        Effect.gen(function* () {
          const t3Code = yield* T3Code;
          yield* t3Code.connect({ id: ID, target: { _tag: "here" } });
          const auth = yield* ConnectorAuth.ConnectorAuth;
          const { authorizationUrl } = yield* auth.begin({
            connectorId: ID,
            deviceId: LAPTOP,
            redirect: { _tag: "paste" },
          });
          // The person approves in T3 Code's page, which returns to J3 Bots with a code.
          const asked = new URL(authorizationUrl).searchParams;
          const back = new URL(asked.get("redirect_uri") ?? "");
          back.searchParams.set("code", "t3-code");
          back.searchParams.set("state", asked.get("state") ?? "");
          yield* auth.complete({ _tag: "device", deviceId: LAPTOP, url: Redacted.make(back.href) });
          assert.include(fake.asked, "POST /oauth/mcp/token");

          const connectors = yield* Connectors;
          yield* connectors.remove({ commandId: CommandId.make("disconnect"), connectorId: ID });
          assert.include(fake.asked, "POST /oauth/mcp/revoke");
        }),
      ),
    SLOW,
  );

  it.live(
    "shows a connector on the server's own machine only to a client that asks for them",
    () =>
      withT3Code("0.1.14", () =>
        Effect.gen(function* () {
          const t3Code = yield* T3Code;
          yield* t3Code.connect({ id: ID, target: { _tag: "here" } });
          assert.isFalse((yield* firstSeen(false)).some((connector) => connector.id === ID));
          assert.isTrue((yield* firstSeen(true)).some((connector) => connector.id === ID));
        }),
      ),
    SLOW,
  );

  it.live(
    "offers no T3 Code older than the first that serves outside clients' events",
    () =>
      withT3Code("0.1.9", () =>
        Effect.gen(function* () {
          const t3Code = yield* T3Code;
          assert.deepStrictEqual(yield* t3Code.find, { _tag: "too-old", version: "0.1.9" });
          assert.deepStrictEqual(yield* t3Code.connect({ id: ID, target: { _tag: "here" } }), {
            _tag: "not-connected",
            found: { _tag: "too-old", version: "0.1.9" },
          });
          assert.isFalse((yield* firstSeen(true)).some((connector) => connector.id === ID));
        }),
      ),
    SLOW,
  );

  it.live(
    "finds none where nothing answers",
    () =>
      Effect.gen(function* () {
        const home = yield* homeNaming(null);
        const nothing = yield* closedPort;
        const found = yield* Effect.gen(function* () {
          return yield* (yield* T3Code).find;
        }).pipe(Effect.provide(domainFor(home, nothing)));
        assert.deepStrictEqual(found, { _tag: "not-found" });
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
    SLOW,
  );
});
