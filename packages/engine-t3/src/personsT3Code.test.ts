// SPDX-License-Identifier: AGPL-3.0-or-later
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import { findLocalT3Code, isT3CodeVersionAtLeast, t3CodeHome } from "./personsT3Code.ts";

// A fictional machine: T3 Code servers on loopback ports, each answering its
// descriptor as given, and nothing at all on any other port.

type Answer =
  | { readonly _tag: "descriptor"; readonly environmentId: string; readonly version: string }
  | { readonly _tag: "status"; readonly status: number }
  | { readonly _tag: "silent" };

const descriptor = (environmentId: string, version = "0.1.14"): Answer => ({
  _tag: "descriptor",
  environmentId,
  version,
});

const machine = (ports: Readonly<Record<number, Answer>>) => {
  const asked: Array<string> = [];
  const client = HttpClient.make((request, url) => {
    asked.push(url.href);
    const answer = ports[Number(url.port)];
    if (answer === undefined) {
      return Effect.fail(
        new HttpClientError.HttpClientError({
          reason: new HttpClientError.TransportError({ request, description: "refused" }),
        }),
      );
    }
    switch (answer._tag) {
      case "silent":
        return Effect.never;
      case "status":
        return Effect.succeed(
          HttpClientResponse.fromWeb(request, new Response(null, { status: answer.status })),
        );
      case "descriptor":
        return Effect.succeed(
          HttpClientResponse.fromWeb(
            request,
            Response.json({
              environmentId: answer.environmentId,
              label: "Studio\u0007",
              platform: { os: "linux", arch: "x64" },
              serverVersion: answer.version,
              capabilities: { repositoryIdentity: true },
            }),
          ),
        );
    }
  });
  return { asked, layer: Layer.succeed(HttpClient.HttpClient, client) };
};

/** A T3 Code home in a temporary folder, with a runtime file that names `port`, when given. */
const homeWith = Effect.fn(function* (runtime: string | null) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* fs.makeTempDirectoryScoped();
  if (runtime !== null) {
    yield* fs.makeDirectory(path.join(home, "userdata"));
    yield* fs.writeFileString(path.join(home, "userdata", "server-runtime.json"), runtime);
  }
  return home;
});

const find = (
  home: string,
  ports: Readonly<Record<number, Answer>>,
  engine: { readonly port?: number; readonly environment?: string } = {},
) => {
  const fake = machine(ports);
  return findLocalT3Code({
    home,
    defaultPort: 3773,
    enginePort: engine.port ?? 3738,
    engineEnvironment: Option.fromNullishOr(engine.environment),
  }).pipe(
    Effect.provide(fake.layer),
    Effect.map((found) => ({ found, asked: fake.asked })),
  );
};

describe("findLocalT3Code", () => {
  it.effect("reads the port its runtime file names, on loopback, and the descriptor there", () =>
    Effect.gen(function* () {
      const home = yield* homeWith(JSON.stringify({ port: 41_234, origin: "ignored" }));
      const { found, asked } = yield* find(home, { 41_234: descriptor("env-person") });
      assert.isTrue(Option.isSome(found));
      if (Option.isNone(found)) return;
      assert.strictEqual(found.value.origin.href, "http://127.0.0.1:41234/");
      assert.deepStrictEqual(found.value.description, {
        environmentId: "env-person",
        version: "0.1.14",
        label: "Studio",
      });
      assert.deepStrictEqual(asked, ["http://127.0.0.1:41234/.well-known/t3/environment"]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("tries the default port when the runtime file is missing or names none", () =>
    Effect.gen(function* () {
      for (const runtime of [null, "{}", "not json", JSON.stringify({ port: 0 })]) {
        const home = yield* homeWith(runtime);
        const { found } = yield* find(home, { 3773: descriptor("env-person") });
        assert.strictEqual(Option.getOrNull(found)?.origin.port, "3773", String(runtime));
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("never offers J3 Bots' own engine, by its port or its environment", () =>
    Effect.gen(function* () {
      const byPort = yield* homeWith(JSON.stringify({ port: 3738 }));
      const port = yield* find(byPort, { 3738: descriptor("env-person") }, { port: 3738 });
      assert.isTrue(Option.isNone(port.found));
      assert.isFalse(port.asked.some((href) => href.includes(":3738/")));

      const byEnvironment = yield* homeWith(JSON.stringify({ port: 41_234 }));
      const environment = yield* find(
        byEnvironment,
        { 41_234: descriptor("env-engine"), 3773: descriptor("env-person") },
        { environment: "env-engine" },
      );
      assert.strictEqual(
        Option.getOrNull(environment.found)?.description.environmentId,
        "env-person",
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("finds none where nothing, or something other than T3 Code, answers", () =>
    Effect.gen(function* () {
      const home = yield* homeWith(JSON.stringify({ port: 41_234 }));
      const refused = yield* find(home, {});
      assert.isTrue(Option.isNone(refused.found));
      const other = yield* find(home, {
        41_234: { _tag: "status", status: 302 },
        3773: { _tag: "status", status: 404 },
      });
      assert.isTrue(Option.isNone(other.found));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live("gives up on a port that never answers", () =>
    Effect.gen(function* () {
      const home = yield* homeWith(JSON.stringify({ port: 41_234 }));
      const { found } = yield* find(home, {
        41_234: { _tag: "silent" },
        3773: descriptor("env-person"),
      });
      assert.strictEqual(Option.getOrNull(found)?.origin.port, "3773");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});

describe("t3CodeHome", () => {
  it.effect("follows T3CODE_HOME as T3 Code does, with ~ for the user's home, else ~/.t3", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      // Absolute on whichever platform runs the test: `/` here, a drive's root on Windows.
      const root = path.parse(path.resolve(".")).root;
      const userHome = path.join(root, "home", "sam");
      const home = (variable: Option.Option<string>) => t3CodeHome(path, { variable, userHome });
      const elsewhere = path.join(root, "srv", "t3");
      assert.strictEqual(home(Option.some(elsewhere)), elsewhere);
      assert.strictEqual(home(Option.some(`  ${elsewhere}  `)), elsewhere);
      assert.strictEqual(home(Option.some("~")), userHome);
      assert.strictEqual(home(Option.some("~/t3")), path.join(userHome, "t3"));
      for (const variable of [Option.none(), Option.some(""), Option.some("relative/t3")]) {
        assert.strictEqual(home(variable), path.join(userHome, ".t3"));
      }
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});

describe("isT3CodeVersionAtLeast", () => {
  it("compares the first three numbers, a nightly as its release", () => {
    assert.isTrue(isT3CodeVersionAtLeast("0.1.12", "0.1.12"));
    assert.isTrue(isT3CodeVersionAtLeast("0.1.14-nightly.20261101", "0.1.12"));
    assert.isTrue(isT3CodeVersionAtLeast("v0.2.0", "0.1.12"));
    assert.isFalse(isT3CodeVersionAtLeast("0.1.9", "0.1.12"));
    assert.isFalse(isT3CodeVersionAtLeast("dev", "0.1.12"));
  });
});
