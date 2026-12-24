// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { codexScreenModel } from "./codex.ts";
import { makeCodexServers } from "./codexServers.ts";
import { fakeHarness } from "./fakeHarness.ts";
import type { ScreenSession, ScreenTurn } from "./model.ts";

/**
 * Codex's app server, with as many threads as it is asked for ("t1", "t2",
 * …), each turn answered by its words: `hang` writes one piece and waits to be
 * stopped, `ask` asks something of its client, is slow to begin and writes
 * nothing, `fail <info>` fails so, `retry` breaks off and begins again, `die`
 * ends the process, and anything else is told back. Its live voice answers any
 * offer.
 */
const CODEX = `
if (process.argv[2] === "debug") {
  const armed = (slug) => ({ slug, tool_mode: "code_mode_only", multi_agent_version: "v2",
    experimental_supported_tools: ["clock"], apply_patch_tool_type: "freeform",
    shell_type: "unified_exec", supports_search_tool: true, context_window: 272000 });
  say({ models: [armed("gpt-6.3-astra"), armed("gpt-6.1-terra"), armed("gpt-6-luna")] });
  process.exit(0);
}
const catalog = process.argv.find((arg) => arg.startsWith("model_catalog_json="));
note({ catalog: JSON.parse(fs.readFileSync(catalog.slice(catalog.indexOf("=") + 1), "utf8")) });
const threads = new Map();
listen(({ id, method, params }) => {
  const answer = (result) => say({ id, result });
  if (method === "initialize") answer({});
  if (method === "account/read") answer({ account: process.env.FAKE_SIGNED_OUT ? null : {}, requiresOpenaiAuth: true });
  if (method === "config/read") answer({ config: { mcp_servers: { j3: { url: "http://j3", bearer_token: "secret" }, "their.s": { command: "run", args: [] } } } });
  if (method === "thread/start") {
    const threadId = "t" + (threads.size + 1);
    threads.set(threadId, { turns: 0, under: false });
    return answer({ thread: { id: threadId } });
  }
  const { threadId } = params ?? {};
  const its = threads.get(threadId);
  if (its === undefined) return;
  const tell = (method, more) => say({ method, params: { threadId, ...more } });
  const begin = () => {
    its.under = true;
    tell("turn/started", { turn: { id: "turn-" + its.turns } });
  };
  const complete = (status, error = null) =>
    tell("turn/completed", { turn: { id: "turn-" + its.turns, status, error } });
  const write = (delta) => tell("item/agentMessage/delta", { itemId: "i", delta });
  if (method === "thread/unsubscribe") answer({ status: "unsubscribed" });
  if (method === "thread/realtime/start") {
    answer({});
    tell("thread/realtime/sdp", { sdp: "answer to " + params.transport.sdp });
  }
  if (method === "thread/realtime/stop") {
    answer({});
    tell("thread/realtime/closed", { reason: "requested" });
  }
  if (method === "turn/interrupt") {
    if (!its.under) return say({ id, error: { code: -32600, message: "no active turn to interrupt" } });
    answer({});
    write("written as it stopped");
    complete("interrupted");
  }
  if (method === "turn/start") {
    its.turns++;
    its.under = false;
    const text = params.input.find((part) => part.type === "text")?.text ?? "speech";
    const [word, info] = text.split(" ");
    if (word === "die") process.exit();
    if (word === "ask") say({ id: "its own", method: "item/tool/requestUserInput", params: {} });
    answer({ turn: { id: "turn-" + its.turns } });
    if (word === "ask") return void setTimeout(begin, 50);
    begin();
    if (word === "fail") return complete("failed", { message: "It failed", codexErrorInfo: JSON.parse(info) });
    write(word);
    if (word === "hang") return;
    if (word === "retry") return tell("error", { willRetry: true });
    write(", heard");
    complete("completed");
  }
});
`;

const turnOf = (text: string, speech: Uint8Array | null = null): ScreenTurn => ({
  text,
  picture: new Uint8Array([1, 2, 3]),
  speech,
});
const reply = (session: ScreenSession, turn: ScreenTurn) =>
  session.turn(turn).pipe(Stream.runCollect);

const MODELS = { hearing: "gpt-6.3-astra", seeing: "gpt-6.1-terra" };
const codex = Effect.fnUntraced(function* (before = "") {
  const fake = yield* fakeHarness({ harness: "codex", script: `${before}${CODEX}` });
  const model = codexScreenModel({
    launch: Effect.succeed(fake.launch),
    models: MODELS,
    servers: yield* makeCodexServers(fake.folder),
  });
  return { ...fake, model };
});
const opened = Effect.gen(function* () {
  const fake = yield* codex();
  return { ...fake, session: yield* fake.model.open("Answer in commands.") };
});

const Noted = Schema.fromJsonString(
  Schema.Struct({
    method: Schema.optional(Schema.String),
    params: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
    catalog: Schema.optional(Schema.Unknown),
    args: Schema.optional(Schema.Array(Schema.String)),
  }),
);
const noted = Effect.fnUntraced(function* (notes: Effect.Effect<ReadonlyArray<string>>) {
  return yield* Effect.forEach(yield* notes, (line) => Schema.decodeEffect(Noted)(line));
});
/** What Codex was run as, each time. */
const started = (given: ReadonlyArray<typeof Noted.Type>) =>
  given.flatMap(({ args }) => args?.slice(0, 1) ?? []);

describe.skipIf(process.platform === "win32")("Codex on the screen", () => {
  it.live("gives what is said to the model that hears, and what is typed to the quick one", () =>
    Effect.gen(function* () {
      const { session, notes } = yield* opened;
      assert.deepStrictEqual(yield* reply(session, turnOf("", new Uint8Array([4, 5, 6]))), [
        "speech",
        ", heard",
      ]);
      assert.deepStrictEqual(yield* reply(session, turnOf("typed")), ["typed", ", heard"]);
      const starts = (yield* noted(notes)).flatMap(({ method, params }) =>
        method === "turn/start" ? [params] : [],
      );
      const common = { threadId: "t1", effort: "low", summary: "none" };
      const picture = { type: "image", url: "data:image/jpeg;base64,AQID", detail: "original" };
      assert.deepStrictEqual(starts, [
        {
          ...common,
          model: "gpt-6.3-astra",
          input: [{ type: "audio", url: "data:audio/wav;base64,BAUG" }, picture],
        },
        {
          ...common,
          model: "gpt-6.1-terra",
          input: [{ type: "text", text: "typed", text_elements: [] }, picture],
        },
      ]);
    }).pipe(Effect.scoped),
  );

  it.live("starts with its models' tools taken out and the home's tool servers off", () =>
    Effect.gen(function* () {
      const { notes } = yield* opened;
      const given = yield* noted(notes);
      const toolless = {
        tool_mode: "direct",
        multi_agent_version: "disabled",
        experimental_supported_tools: [],
        apply_patch_tool_type: null,
        shell_type: "disabled",
        supports_search_tool: false,
        context_window: 272000,
      };
      assert.deepStrictEqual(given.find(({ catalog }) => catalog !== undefined)?.catalog, {
        models: [
          { slug: "gpt-6.3-astra", ...toolless },
          { slug: "gpt-6.1-terra", ...toolless },
        ],
      });
      const thread = given.find(({ method }) => method === "thread/start")?.params;
      assert.isDefined(thread);
      assert.strictEqual(thread.developerInstructions, "Answer in commands.");
      assert.isTrue(thread.ephemeral);
      assert.isObject(thread.config);
      assert.deepInclude(thread.config, {
        mcp_servers: {
          j3: { url: "http://j3", enabled: false },
          "their.s": { command: "run", enabled: false },
        },
        "features.code_mode": false,
      });
    }).pipe(Effect.scoped),
  );

  it.live("stops the model when a turn is interrupted, even before the turn is under way", () =>
    Effect.gen(function* () {
      const { session, notes } = yield* opened;
      const cut = yield* session.turn(turnOf("hang")).pipe(Stream.take(1), Stream.runCollect);
      assert.deepStrictEqual(cut, ["hang"]);
      assert.deepStrictEqual(yield* reply(session, turnOf("next")), ["next", ", heard"]);
      const early = yield* Effect.forkChild(reply(session, turnOf("ask")), {
        startImmediately: true,
      });
      yield* Fiber.interrupt(early);
      assert.deepStrictEqual(yield* reply(session, turnOf("last")), ["last", ", heard"]);
      // What it asked for is refused, never answered.
      assert.isTrue((yield* notes).some((line) => line.startsWith('{"id":"its own","error"')));
    }).pipe(Effect.scoped),
  );

  it.live("says why a turn failed without its words, and takes the next", () =>
    Effect.gen(function* () {
      const { session } = yield* opened;
      for (const [info, reason] of [
        ['"usageLimitExceeded"', "limit"],
        ['"unauthorized"', "signed-out"],
        ['{"httpConnectionFailed":{"httpStatusCode":401}}', "signed-out"],
        ['"modelNotFound"', "model"],
        ['{"responseStreamDisconnected":{"httpStatusCode":null}}', "unavailable"],
      ] as const) {
        const failure = yield* Effect.flip(reply(session, turnOf(`fail ${info}`)));
        assert.strictEqual(failure.reason, reason);
        assert.notInclude(failure.detail, "It failed");
      }
      assert.deepStrictEqual(yield* reply(session, turnOf("next")), ["next", ", heard"]);
    }).pipe(Effect.scoped),
  );

  it.live("fails a reply that begins again rather than write it twice", () =>
    Effect.gen(function* () {
      const { session } = yield* opened;
      assert.strictEqual(
        (yield* Effect.flip(reply(session, turnOf("retry")))).reason,
        "unavailable",
      );
      assert.deepStrictEqual(yield* reply(session, turnOf("next")), ["next", ", heard"]);
    }).pipe(Effect.scoped),
  );

  it.live("does not open for an account that is signed out", () =>
    Effect.gen(function* () {
      const { model, left } = yield* codex('process.env.FAKE_SIGNED_OUT = "yes";');
      const failure = yield* Effect.flip(Effect.scoped(model.open("Answer in commands.")));
      assert.strictEqual(failure.reason, "signed-out");
      assert.deepStrictEqual(yield* left, []);
    }).pipe(Effect.scoped),
  );

  it.live("runs its conversations and its ears on one process, each left on its own", () =>
    Effect.gen(function* () {
      const { model, notes } = yield* codex();
      const first = yield* Scope.make();
      const one = yield* model.open("One.").pipe(Scope.provide(first));
      const two = yield* model.open("Two.");
      const call = yield* Effect.flatMap(model.ears.open, (ears) =>
        ears.take({ offer: "offer", prompt: "", vocabulary: "" }),
      );
      assert.strictEqual(call.answer, "answer to offer");
      assert.deepStrictEqual(
        yield* Effect.all([reply(one, turnOf("first")), reply(two, turnOf("second"))], {
          concurrency: "unbounded",
        }),
        [
          ["first", ", heard"],
          ["second", ", heard"],
        ],
      );
      // Left while it writes: its turn is stopped before its thread is.
      yield* Effect.forkScoped(Stream.runDrain(one.turn(turnOf("hang"))), {
        startImmediately: true,
      });
      yield* Scope.close(first, Exit.void);
      assert.deepStrictEqual(yield* reply(two, turnOf("third")), ["third", ", heard"]);
      const given = yield* noted(notes);
      const leaving = given.flatMap(({ method, params }) =>
        method === "turn/interrupt" || method === "thread/unsubscribe"
          ? [`${method} ${String(params?.threadId)}`]
          : [],
      );
      // A stop may be asked for twice: again once the turn is under way.
      assert.deepStrictEqual([...new Set(leaving)], ["turn/interrupt t1", "thread/unsubscribe t1"]);
      assert.deepStrictEqual(started(given), ["debug", "app-server"]);
    }).pipe(Effect.scoped),
  );

  it.live("opens on another process after one ended by itself, or was signed out", () =>
    Effect.gen(function* () {
      const { model, notes } = yield* codex();
      for (const [last, reason] of [
        ["die", "unavailable"],
        ['fail "unauthorized"', "signed-out"],
      ] as const) {
        const session = yield* model.open("Before.");
        const failure = yield* Effect.flip(reply(session, turnOf(last)));
        assert.strictEqual(failure.reason, reason);
      }
      const session = yield* model.open("After.");
      assert.deepStrictEqual(yield* reply(session, turnOf("next")), ["next", ", heard"]);
      const starts = started(yield* noted(notes)).filter((command) => command === "app-server");
      assert.strictEqual(starts.length, 3);
    }).pipe(Effect.scoped),
  );

  it.live("finds the process it was readied with", () =>
    Effect.gen(function* () {
      const { model, notes } = yield* codex();
      yield* model.ready;
      const session = yield* model.open("After.");
      assert.deepStrictEqual(yield* reply(session, turnOf("next")), ["next", ", heard"]);
      assert.deepStrictEqual(started(yield* noted(notes)), ["debug", "app-server"]);
    }).pipe(Effect.scoped),
  );
});
