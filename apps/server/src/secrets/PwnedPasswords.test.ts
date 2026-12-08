// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as TestClock from "effect/testing/TestClock";
import { hashOf, PWNED_RANGE_URL, PwnedPasswords, layer } from "./PwnedPasswords.ts";

const PASSWORD = Redacted.make("correct horse battery staple");
const { prefix, suffix } = hashOf(PASSWORD);

/** Another suffix under the same prefix, as a range lists beside it. */
const OTHER = "0".repeat(35);

type Answer = { readonly status: number; readonly body: string } | "offline" | "never";

/** The real service over a network that answers `answer` and keeps every request. */
const over = (answer: Answer) => {
  const requests: Array<HttpClientRequest.HttpClientRequest> = [];
  const client = HttpClient.make((request) => {
    requests.push(request);
    if (answer === "never") return Effect.never;
    if (answer === "offline") {
      return Effect.fail(
        new HttpClientError.HttpClientError({
          reason: new HttpClientError.TransportError({ request, description: "offline" }),
        }),
      );
    }
    return Effect.succeed(
      HttpClientResponse.fromWeb(request, new Response(answer.body, { status: answer.status })),
    );
  });
  const wire = Layer.succeed(HttpClient.HttpClient, client);
  return { requests, service: layer.pipe(Layer.provide(wire)) };
};

const rangeOf = (answer: Answer) => {
  const { requests, service } = over(answer);
  return Effect.gen(function* () {
    const pwned = yield* PwnedPasswords;
    const result = yield* Effect.result(pwned.range(prefix));
    return { result, requests };
  }).pipe(Effect.provide(service));
};

it.effect("tells the service the hash's first five hex digits alone, asking for padding", () =>
  Effect.gen(function* () {
    const { result, requests } = yield* rangeOf({ status: 200, body: `${OTHER}:3\r\n` });
    assert.strictEqual(result._tag, "Success");
    const [request] = requests;
    if (request === undefined) return assert.fail("nothing was asked");
    assert.strictEqual(requests.length, 1);
    assert.strictEqual(request.method, "GET");
    assert.strictEqual(request.url, `${PWNED_RANGE_URL}${prefix}`);
    assert.match(prefix, /^[0-9A-F]{5}$/);
    assert.strictEqual(request.headers["add-padding"], "true");
    assert.strictEqual(request.body._tag, "Empty");
    // Neither the password nor the rest of its hash is in anything sent.
    const sent = JSON.stringify({ url: request.url, headers: request.headers });
    assert.notInclude(sent.toUpperCase(), suffix);
    assert.notInclude(sent, Redacted.value(PASSWORD));
  }),
);

it.effect("finds the suffix it was seen with, and passes over padding and other suffixes", () =>
  Effect.gen(function* () {
    const seen = yield* rangeOf({
      status: 200,
      body: `${OTHER}:12\r\n${suffix.toLowerCase()}:4\r\n`,
    });
    assert.deepStrictEqual(
      seen.result._tag === "Success" ? [...seen.result.success] : seen.result,
      [OTHER, suffix],
    );
    // Padding lists the suffix with a count of 0: not seen in any breach.
    const padded = yield* rangeOf({ status: 200, body: `${OTHER}:1\n${suffix}:0\n` });
    assert.isTrue(padded.result._tag === "Success" && !padded.result.success.has(suffix));
  }),
);

it.effect("fails, never answers safe, when the service cannot be asked or answers otherwise", () =>
  Effect.gen(function* () {
    for (const answer of [
      "offline",
      { status: 503, body: "" },
      { status: 200, body: "<html>not a range</html>" },
    ] as const) {
      const { result } = yield* rangeOf(answer);
      assert.strictEqual(
        result._tag === "Failure" ? result.failure._tag : "answered",
        "LeakCheckUnavailable",
      );
    }
    // One that never answers is given up on.
    const waiting = yield* Effect.forkChild(rangeOf("never"));
    yield* TestClock.adjust("11 seconds");
    const { result } = yield* Fiber.join(waiting);
    assert.strictEqual(
      result._tag === "Failure" ? result.failure._tag : "answered",
      "LeakCheckUnavailable",
    );
  }),
);
