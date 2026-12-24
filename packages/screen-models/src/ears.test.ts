// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as TestClock from "effect/testing/TestClock";
import { type AppServer, codexFailed } from "./appServer.ts";
import { makeCodexServers } from "./codexServers.ts";
import { codexEars } from "./ears.ts";
import { fakeHarness } from "./fakeHarness.ts";
import type { ScreenEars } from "./model.ts";

/**
 * Codex's app server with a live voice: it answers a call's offer, and then
 * begins a turn for what it heard, as the real one does. FAKE_CONFIG is what
 * its home says; the offer `fail <message>` is refused so.
 */
const CODEX = `
if (process.argv[2] === "debug") {
  say({ models: [{ slug: "gpt-6.1-terra" }] });
  process.exit(0);
}
listen(({ id, method, params }) => {
  const answer = (result) => say({ id, result });
  if (method === "initialize") answer({});
  if (method === "account/read") answer({ account: {}, requiresOpenaiAuth: true });
  if (method === "config/read") answer({ config: JSON.parse(process.env.FAKE_CONFIG) });
  if (method === "thread/start") answer({ thread: { id: "t" } });
  if (method === "thread/realtime/start") {
    answer({});
    const { sdp } = params.transport;
    if (sdp.startsWith("fail ")) {
      return say({ method: "thread/realtime/error", params: { threadId: "t", message: sdp.slice(5) } });
    }
    say({ method: "thread/realtime/started", params: { threadId: "t", version: "v3" } });
    say({ method: "thread/realtime/sdp", params: { threadId: "t", sdp: "answer to " + sdp } });
    say({ method: "turn/started", params: { threadId: "t", turn: { id: "stray" } } });
  }
  if (method === "thread/unsubscribe") answer({ status: "unsubscribed" });
  if (method === "turn/interrupt") {
    answer({});
    if (process.env.FAKE_ENDS) say({ method: "thread/realtime/closed", params: { threadId: "t", reason: "expired" } });
  }
  if (method === "thread/realtime/stop") {
    answer({});
    say({ method: "thread/realtime/closed", params: { threadId: "t", reason: "requested" } });
  }
});
`;

const earsOn = Effect.fnUntraced(function* (config: unknown, before = "") {
  const fake = yield* fakeHarness({
    harness: "codex",
    script: `process.env.FAKE_CONFIG = ${JSON.stringify(JSON.stringify(config))};${before}${CODEX}`,
  });
  const model = "gpt-6.1-terra";
  const servers = yield* makeCodexServers(fake.folder);
  return { ...fake, ears: codexEars({ server: servers.of(fake.launch, [model]), model }) };
});
/** Has `ears` readied, and then take a call. */
const take = (ears: ScreenEars, offer: string) =>
  Effect.flatMap(ears.open, (ready) =>
    ready.take({ offer, prompt: "Only listen.", vocabulary: "Ada" }),
  );

const Noted = Schema.fromJsonString(
  Schema.Struct({
    method: Schema.optional(Schema.String),
    params: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  }),
);
const asked = Effect.fnUntraced(function* (notes: Effect.Effect<ReadonlyArray<string>>) {
  return yield* Effect.forEach(yield* notes, (line) => Schema.decodeEffect(Noted)(line));
});

describe.skipIf(process.platform === "win32")("live ears on Codex", () => {
  it.live("answer the page's call, stop what the service begins, and hang up with the scope", () =>
    Effect.gen(function* () {
      const { ears, notes } = yield* earsOn({});
      const answer = yield* Effect.scoped(
        Effect.gen(function* () {
          const call = yield* take(ears, "offer");
          while (!(yield* asked(notes)).some(({ method }) => method === "turn/interrupt")) {
            yield* Effect.sleep("10 millis");
          }
          return call.answer;
        }),
      );
      assert.strictEqual(answer, "answer to offer");
      // Nothing waits for Codex to have been told that the thread is left.
      while (!(yield* asked(notes)).some(({ method }) => method === "thread/unsubscribe")) {
        yield* Effect.sleep("10 millis");
      }
      const said = yield* asked(notes);
      assert.deepStrictEqual(
        said.flatMap(({ method, params }) => (method === "turn/interrupt" ? [params] : [])),
        [{ threadId: "t", turnId: "stray" }],
      );
      assert.deepStrictEqual(
        said.slice(-2).map(({ method }) => method),
        ["thread/realtime/stop", "thread/unsubscribe"],
      );
    }).pipe(Effect.scoped),
  );

  it.live("keep the line beside the call with the account's own provider, or open none", () =>
    Effect.gen(function* () {
      const beside = Effect.fnUntraced(function* (config: unknown) {
        const { ears, notes } = yield* earsOn(config);
        yield* Effect.scoped(take(ears, "offer"));
        const thread = (yield* asked(notes)).find(({ method }) => method === "thread/start");
        const given = yield* Schema.decodeUnknownEffect(
          Schema.Struct({
            config: Schema.Struct({
              experimental_realtime_ws_base_url: Schema.optional(Schema.String),
            }),
          }),
        )(thread?.params);
        return given.config.experimental_realtime_ws_base_url;
      });
      assert.isUndefined(yield* beside({ model_provider: null }));
      assert.strictEqual(
        yield* beside({
          model_provider: "j3",
          model_providers: { j3: { base_url: "https://proxy.example/v1" } },
        }),
        "https://proxy.example/v1",
      );
      const { ears, notes } = yield* earsOn({ model_provider: "j3", model_providers: { j3: {} } });
      const failure = yield* Effect.flip(Effect.scoped(take(ears, "offer")));
      assert.strictEqual(failure.reason, "unavailable");
      assert.isFalse(
        (yield* asked(notes)).some(({ method }) => method === "thread/realtime/start"),
      );
    }).pipe(Effect.scoped),
  );

  it.live("say why there is no call, and never what it held", () =>
    Effect.gen(function* () {
      const { ears } = yield* earsOn({});
      for (const [message, reason] of [
        ["You hit your usage limit v=0 secret", "limit"],
        ["unexpected status 401 Unauthorized secret", "signed-out"],
        ["unexpected status 404 Not Found secret", "unavailable"],
      ] as const) {
        const failure = yield* Effect.flip(Effect.scoped(take(ears, `fail ${message}`)));
        assert.strictEqual(failure.reason, reason);
        assert.notInclude(failure.detail, "secret");
      }
    }).pipe(Effect.scoped),
  );

  it.live("take no call once their process ended", () =>
    Effect.gen(function* () {
      const { ears } = yield* earsOn(
        {},
        'if (process.argv[2] !== "debug") setTimeout(() => process.exit(), 1_500);',
      );
      const failure = yield* Effect.gen(function* () {
        const ready = yield* ears.open;
        while (!(yield* ready.gone)) yield* Effect.sleep("20 millis");
        return yield* Effect.flip(ready.take({ offer: "offer", prompt: "", vocabulary: "" }));
      }).pipe(Effect.scoped);
      assert.strictEqual(failure.reason, "unavailable");
    }).pipe(Effect.scoped),
  );

  it.live("tell when the call ends by itself", () =>
    Effect.gen(function* () {
      const { ears } = yield* earsOn({}, `process.env.FAKE_ENDS = "yes";`);
      const failure = yield* Effect.flip(
        Effect.scoped(Effect.flatMap(take(ears, "offer"), ({ ended }) => ended)),
      );
      assert.strictEqual(failure.reason, "unavailable");
    }).pipe(Effect.scoped),
  );
});

it.effect("let go at once of a call the service never answers, and of the process only after", () =>
  Effect.gen(function* () {
    const asked: Array<string> = [];
    let spent = 0;
    const answers = new Map<string, unknown>([
      ["config/read", { config: {} }],
      ["thread/start", { thread: { id: "t" } }],
    ]);
    const server: AppServer = {
      ask: (method) => void asked.push(method),
      request: (method, _params, decode) =>
        Effect.mapError(
          Effect.fromOption(Option.flatMap(Option.some(answers.get(method)), decode)),
          () => codexFailed("unavailable", method),
        ),
      cwd: "/",
      threads: new Map(),
      spend: () => void spent++,
    };
    const seat = yield* Scope.make();
    const ears = codexEars({ server: Effect.succeed(server), model: "gpt-6.1-terra" });
    const ready = yield* ears.open.pipe(Scope.provide(seat));
    const call = yield* Scope.make();
    yield* ready
      .take({ offer: "offer", prompt: "", vocabulary: "" })
      .pipe(Scope.provide(call), Effect.forkIn(call, { startImmediately: true }));
    // No time passes: the page goes on to the next account only after it.
    yield* Scope.close(call, Exit.void);
    assert.deepStrictEqual(asked, ["thread/realtime/start", "thread/realtime/stop"]);
    const leaving = yield* Effect.forkChild(Scope.close(seat, Exit.void), {
      startImmediately: true,
    });
    yield* TestClock.adjust("9 seconds");
    assert.deepStrictEqual([asked.length, spent], [2, 0]);
    yield* TestClock.adjust("2 seconds");
    yield* Fiber.join(leaving);
    assert.deepStrictEqual([asked.at(-1), spent], ["thread/unsubscribe", 1]);
  }),
);
