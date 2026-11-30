// SPDX-License-Identifier: AGPL-3.0-or-later
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import { ServerConfig } from "../../config.ts";
import * as Layout from "../../Layout.ts";
import * as TestDatabase from "../../testing/database.ts";
import { ensureBundledExtensions, missingBundledExtensions } from "./extensions.ts";

/** A client that refuses every request, and counts them. */
const refusing = () => {
  const asked = { count: 0 };
  const client = HttpClient.make((request) =>
    Effect.sync(() => {
      asked.count += 1;
      return HttpClientResponse.fromWeb(request, new Response(null, { status: 503 }));
    }),
  );
  return { asked, client };
};

const ensure = (client: HttpClient.HttpClient) =>
  Effect.gen(function* () {
    const { home } = yield* ServerConfig;
    const files = yield* Layout.Layout;
    return yield* ensureBundledExtensions({ home, files, client });
  });

const layer = Layout.layer.pipe(
  Layer.provideMerge(TestDatabase.layer),
  Layer.provideMerge(NodeServices.layer),
);

// Each test on a home of its own: what one remembers is not the other's.
describe("the extensions that come with the server's browser", () => {
  it.effect("start without one whose download failed, and ask for it again an hour later", () =>
    Effect.gen(function* () {
      const { home } = yield* ServerConfig;
      const { asked, client } = refusing();
      assert.deepStrictEqual(yield* ensure(client), []);
      assert.strictEqual(asked.count, 1);
      const [missing] = yield* missingBundledExtensions(home);
      assert.deepStrictEqual(missing?.failed, { reason: "unreachable", retryAt: 3_600_000 });

      // The next start, within the hour, asks nothing.
      yield* TestClock.adjust("59 minutes");
      assert.deepStrictEqual(yield* ensure(client), []);
      assert.strictEqual(asked.count, 1);

      yield* TestClock.adjust("1 minute");
      assert.deepStrictEqual(yield* ensure(client), []);
      assert.strictEqual(asked.count, 2);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("give up on a download that does not end in 45 seconds", () =>
    Effect.gen(function* () {
      const { home } = yield* ServerConfig;
      const asked = yield* Deferred.make<void>();
      const silent = HttpClient.make(() =>
        Effect.andThen(Deferred.succeed(asked, undefined), Effect.never),
      );
      const started = yield* ensure(silent).pipe(Effect.forkChild);
      // From the moment it asks: the time before is spent on the home's files.
      yield* Deferred.await(asked);
      yield* TestClock.adjust("45 seconds");
      assert.deepStrictEqual(yield* Fiber.join(started), []);
      const [missing] = yield* missingBundledExtensions(home);
      assert.strictEqual(missing?.failed?.reason, "timeout");
    }).pipe(Effect.provide(layer)),
  );
});
