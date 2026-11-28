// SPDX-License-Identifier: AGPL-3.0-or-later
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import type { Resolver } from "@j3-bots/connectors/guard";
import * as Effect from "effect/Effect";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as NetAddress from "effect/net/NetAddress";
import * as Stream from "effect/Stream";
import { fetchIconFile, type IconFetch, type IconNetwork, makeIconFetch } from "./iconFetch.ts";

const PAGE = "https://bakery.example/orders";

/** Invented names: the bakery's own is public, its office's and the rebinding one are not. */
const NAMES: Readonly<Record<string, ReadonlyArray<{ address: string; family: number }>>> = {
  "bakery.example": [{ address: "1.2.3.4", family: 4 }],
  "office.bakery.example": [{ address: "10.0.0.7", family: 4 }],
  "split.bakery.example": [
    { address: "1.2.3.6", family: 4 },
    { address: "fd00::7", family: 6 },
  ],
  "rebound.bakery.example": [{ address: "127.0.0.1", family: 4 }],
  "icons.localhost": [{ address: "127.0.0.1", family: 4 }],
};

const resolve: Resolver = async (host) => NAMES[host] ?? [];

/**
 * A site on the loopback that counts what is asked of it: `/icon.svg` an
 * icon, `/endless` a body that never ends. The paths and the `Host` each
 * request named, as it came.
 */
const loopbackSite = Effect.gen(function* () {
  const asked: Array<string> = [];
  yield* HttpServer.serveEffect(
    Effect.map(HttpServerRequest.HttpServerRequest, (request) => {
      asked.push(`${request.headers["host"] ?? ""}${request.url}`);
      return request.url === "/endless"
        ? HttpServerResponse.stream(Stream.forever(Stream.succeed(new Uint8Array(64 * 1024))), {
            contentType: "image/png",
          })
        : HttpServerResponse.text("<svg/>", { contentType: "image/svg+xml" });
    }),
  );
  const { address } = yield* HttpServer.HttpServer;
  if (!NetAddress.isInetAddress(address)) return yield* Effect.die("The site listens on TCP");
  return { port: address.port, asked };
});

const through = (network: IconNetwork) => makeIconFetch(network, resolve);

describe("an icon file a host fetches", () => {
  it.live("is never asked of the host's machine, its network or a cloud's metadata", () =>
    Effect.gen(function* () {
      const { port, asked } = yield* loopbackSite;
      const icons = yield* through("public");
      for (const url of [
        `http://127.0.0.1:${port}/icon.svg`,
        `https://127.0.0.1:${port}/icon.svg`,
        `https://localhost:${port}/icon.svg`,
        `https://[::1]:${port}/icon.svg`,
        `https://[::ffff:127.0.0.1]:${port}/icon.svg`,
        "http://169.254.169.254/latest/meta-data/",
        "https://169.254.169.254/latest/meta-data/",
        "https://192.168.1.1/favicon.ico",
        // Names that resolve to the loopback, the office's network, or to it among public addresses.
        `https://rebound.bakery.example:${port}/icon.svg`,
        "https://office.bakery.example/icon.png",
        "https://split.bakery.example/icon.png",
      ])
        assert.isNull(yield* fetchIconFile(url, PAGE, icons), url);
      assert.deepStrictEqual(asked, []);
    }).pipe(Effect.scoped, Effect.provide(NodeHttpServer.layerTest)),
  );

  it.live("follows a redirect only to where it could have been asked first", () =>
    Effect.gen(function* () {
      const { port, asked } = yield* loopbackSite;
      const icons = yield* through("public");
      // A public site's answer, which sends the request on to the host's loopback.
      const redirected: IconFetch = {
        ...icons,
        fetch: async (input, init) =>
          String(input).startsWith("https://files.bakery.example/")
            ? new Response(null, {
                status: 302,
                headers: { location: `http://127.0.0.1:${port}/icon.svg` },
              })
            : icons.fetch(input, init),
      };
      assert.isNull(
        yield* fetchIconFile("https://files.bakery.example/icon.svg", PAGE, redirected),
      );
      assert.deepStrictEqual(asked, []);
    }).pipe(Effect.scoped, Effect.provide(NodeHttpServer.layerTest)),
  );

  it.live("fetches nothing for a page that is itself on the host's network", () =>
    Effect.gen(function* () {
      const { port, asked } = yield* loopbackSite;
      // Even where the loopback may be asked, as in the checks, the page's own network may not.
      const icons = yield* through("loopback-too");
      const icon = `http://icons.localhost:${port}/icon.svg`;
      assert.isNull(yield* fetchIconFile(icon, "http://192.168.1.10/", icons));
      assert.isNull(yield* fetchIconFile(icon, "https://office.bakery.example/", icons));
      assert.deepStrictEqual(asked, []);
    }).pipe(Effect.scoped, Effect.provide(NodeHttpServer.layerTest)),
  );

  it.live("connects to the address checked, naming the site, and gives up past its cap", () =>
    Effect.gen(function* () {
      const { port, asked } = yield* loopbackSite;
      const icons = yield* through("loopback-too");
      const file = yield* fetchIconFile(`http://icons.localhost:${port}/icon.svg`, PAGE, icons);
      assert.deepStrictEqual(file, {
        type: "image/svg+xml",
        bytes: new TextEncoder().encode("<svg/>"),
      });
      assert.deepStrictEqual(asked, [`icons.localhost:${port}/icon.svg`]);
      assert.isNull(yield* fetchIconFile(`http://icons.localhost:${port}/endless`, PAGE, icons));
    }).pipe(Effect.scoped, Effect.provide(NodeHttpServer.layerTest)),
  );
});
