// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { claudeScreenModel } from "./claude.ts";
import { fakeHarness } from "./fakeHarness.ts";
import type { ScreenSession, ScreenTurn } from "./model.ts";

/**
 * Claude Code's protocol, each turn answered by its words: `hang` writes one
 * piece and waits to be stopped, `fail <error>` fails so, `die` ends the
 * process, and anything else is told back after some reasoning.
 */
const CLAUDE = `
const event = (event) => say({ type: "stream_event", event });
const write = (text) => event({ type: "content_block_delta", index: 1, delta: { type: "text_delta", text } });
listen((message) => {
  if (message.type === "control_request" && message.request.subtype === "initialize") {
    say({ type: "control_response", response: { subtype: "success", request_id: message.request_id, response: {} } });
  } else if (message.type === "control_request") {
    say({ type: "control_response", response: { subtype: "success", request_id: message.request_id } });
    write("written as it stopped");
    say({ type: "result", subtype: "error_during_execution", is_error: true });
  } else {
    const [word, error] = message.message.content[0].text.split(" ");
    say({ type: "system", subtype: "init", tools: word === "armed" ? ["Bash"] : [] });
    if (word === "die") process.exit(1);
    event({ type: "message_start" });
    if (word === "fail") {
      say({ type: "assistant", error, message: { content: [{ type: "text", text: "It failed" }] } });
      say({ type: "result", subtype: "success", is_error: true });
      return;
    }
    event({ type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "reasoning" } });
    write(word);
    if (word === "hang") return;
    write(", heard");
    say({ type: "result", subtype: "success", is_error: false });
  }
});
`;

const typed = (text: string): ScreenTurn => ({
  text,
  picture: new Uint8Array([1, 2, 3]),
  speech: null,
});
const reply = (session: ScreenSession, text: string) =>
  session.turn(typed(text)).pipe(Stream.runCollect);

const opened = Effect.gen(function* () {
  const fake = yield* fakeHarness({ harness: "claude-code", script: CLAUDE });
  const model = claudeScreenModel({
    launch: Effect.succeed(fake.launch),
    model: "claude-sonnet-5-6",
    folder: fake.folder,
  });
  return { ...fake, session: yield* model.open("Answer in commands.") };
});

describe.skipIf(process.platform === "win32")("Claude Code on the screen", () => {
  it.live("answers turn after turn with what the model writes, never what it reasons", () =>
    Effect.gen(function* () {
      const { session, notes } = yield* opened;
      assert.deepStrictEqual(yield* reply(session, "one"), ["one", ", heard"]);
      assert.deepStrictEqual(yield* reply(session, "two"), ["two", ", heard"]);
      // The picture goes with the words, after them.
      assert.include((yield* notes).at(-1), '"media_type":"image/jpeg","data":"AQID"');
    }).pipe(Effect.scoped),
  );

  it.live("stops the model when a turn is interrupted, and nothing of it reaches the next", () =>
    Effect.gen(function* () {
      const { session, notes } = yield* opened;
      const cut = yield* session.turn(typed("hang")).pipe(Stream.take(1), Stream.runCollect);
      assert.deepStrictEqual(cut, ["hang"]);
      assert.deepStrictEqual(yield* reply(session, "next"), ["next", ", heard"]);
      assert.lengthOf(
        (yield* notes).filter((line) => line.includes('"interrupt"')),
        1,
      );
    }).pipe(Effect.scoped),
  );

  it.live("says why a turn failed without its words, and takes the next", () =>
    Effect.gen(function* () {
      const { session } = yield* opened;
      for (const [error, reason] of [
        ["rate_limit", "limit"],
        ["authentication_failed", "signed-out"],
        ["model_not_found", "model"],
        ["server_error", "unavailable"],
      ] as const) {
        const failure = yield* Effect.flip(reply(session, `fail ${error}`));
        assert.strictEqual(failure.reason, reason);
        assert.notInclude(failure.detail, "It failed");
      }
      assert.deepStrictEqual(yield* reply(session, "next"), ["next", ", heard"]);
    }).pipe(Effect.scoped),
  );

  it.live("fails the turn and every later one once the process is gone", () =>
    Effect.gen(function* () {
      const { session } = yield* opened;
      assert.strictEqual((yield* Effect.flip(reply(session, "die"))).reason, "unavailable");
      assert.strictEqual((yield* Effect.flip(reply(session, "next"))).reason, "unavailable");
    }).pipe(Effect.scoped),
  );

  it.live("refuses to go on with a harness that offers the model a tool", () =>
    Effect.gen(function* () {
      const { session } = yield* opened;
      assert.strictEqual((yield* Effect.flip(reply(session, "armed"))).reason, "unavailable");
      assert.strictEqual((yield* Effect.flip(reply(session, "next"))).reason, "unavailable");
    }).pipe(Effect.scoped),
  );
});
