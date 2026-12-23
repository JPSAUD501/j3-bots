// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { codexEars } from "./ears.ts";
import { fakeHarness } from "./fakeHarness.ts";
import type { ScreenEars } from "./model.ts";

/**
 * Codex's app server with a live voice: it answers a call's offer, and then
 * begins a turn for what it heard, as the real one does. FAKE_CONFIG is what
 * its home says; the offer `fail <message>` is refused so.
 */
const CODEX = `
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
  return {
    ...fake,
    ears: codexEars({
      launch: Effect.succeed(fake.launch),
      model: "gpt-6.1-terra",
      folder: fake.folder,
    }),
  };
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
      const said = yield* asked(notes);
      assert.deepStrictEqual(
        said.flatMap(({ method, params }) => (method === "turn/interrupt" ? [params] : [])),
        [{ threadId: "t", turnId: "stray" }],
      );
      assert.strictEqual(said.at(-1)?.method, "thread/realtime/stop");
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
      const { ears } = yield* earsOn({}, "setTimeout(() => process.exit(), 1_500);");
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
