// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import {
  type CodexConfig,
  codexFailed,
  plainThread,
  readyInTime,
  startAppServer,
} from "./appServer.ts";
import { sessionFolder } from "./child.ts";
import type { HarnessLaunch, ReadyEars, ScreenEars, ScreenModelFailed } from "./model.ts";

/**
 * Codex's live voice as ears alone (decision 0195): a call between the page
 * that has the microphone and the service, which Codex sets up with the
 * account and the endpoint of its home. The sound goes straight from the page
 * to the service, and the words come straight back to it; only the call's
 * offer and answer pass through here.
 *
 * Everything Codex calls experimental is in this file. **Verified** on
 * 0.178.0, through CLIProxyAPI 7.2.99:
 *
 * - The service answers what it hears by handing it to Codex, whatever the
 *   settings, which then begins a turn of the thread. Each is stopped as it
 *   begins (380 of 380), and the call goes on.
 * - Codex keeps a line of its own beside the call, which it opens to OpenAI
 *   when it is told no other address: with another provider that would carry
 *   that one's key there. So it is given the provider's address, and a
 *   provider without one has no ears ({@link besideCall}).
 */

/** How long the service gets to answer the page's offer. */
const ANSWER_BUDGET = "20 seconds";
/** How long the call gets to end as it is stopped, before its process is. */
const STOP_BUDGET = "3 seconds";

/**
 * The address for the line beside the call: null to leave it to Codex, when
 * the account is reached as Codex itself does; none when it is not known.
 */
const besideCall = (config: CodexConfig): Option.Option<string | null> => {
  const provider = config.model_provider ?? "openai";
  const own = config.model_providers?.[provider];
  if (own !== undefined) return Option.fromNullishOr(own.base_url);
  return provider === "openai" ? Option.some(config.openai_base_url ?? null) : Option.none();
};

const Told = Schema.Union([
  Schema.Struct({
    method: Schema.Literal("thread/realtime/sdp"),
    params: Schema.Struct({ sdp: Schema.String }),
  }),
  Schema.Struct({
    method: Schema.Literal("thread/realtime/error"),
    params: Schema.Struct({ message: Schema.String }),
  }),
  Schema.Struct({ method: Schema.Literal("thread/realtime/closed") }),
  Schema.Struct({
    method: Schema.Literal("turn/started"),
    params: Schema.Struct({ turn: Schema.Struct({ id: Schema.String }) }),
  }),
]);
const decodeTold = Schema.decodeUnknownOption(Told);

/** Why the service gave no call, from words that may hold the call itself: only what they are about is kept. */
const refusalOf = (message: string) => {
  if (/\b429\b|usage limit|rate limit|quota/i.test(message)) {
    return codexFailed("limit", "The live voice has no allowance left");
  }
  if (/\b401\b|unauthorized/i.test(message)) {
    return codexFailed("signed-out", "The live voice did not take the account");
  }
  const status = /\b[45]\d\d\b/.exec(message)?.[0];
  return codexFailed(
    "unavailable",
    `The live voice broke off${status === undefined ? "" : ` (${status})`}`,
  );
};

const open = Effect.fn("CodexEars.open")(function* (
  launch: HarnessLaunch,
  model: string,
  folder: string,
): Effect.fn.Return<ReadyEars, ScreenModelFailed, Scope.Scope> {
  const own = yield* sessionFolder(folder);
  const answer = yield* Deferred.make<string, ScreenModelFailed>();
  const ended = yield* Deferred.make<never, ScreenModelFailed>();
  const closed = yield* Deferred.make<void>();
  const end = (failure: ScreenModelFailed) => {
    Deferred.doneUnsafe(answer, Effect.fail(failure));
    Deferred.doneUnsafe(ended, Effect.fail(failure));
  };
  let thread = "";
  const server = yield* startAppServer({
    launch,
    args: [],
    cwd: own.empty,
    // What the page has already, and what is made of it.
    untold: [
      "item/started",
      "item/completed",
      "thread/realtime/itemAdded",
      "thread/realtime/outputAudio/delta",
      "thread/realtime/transcript/delta",
      "thread/realtime/transcript/done",
    ],
    onTold: (raw) => {
      const told = Option.getOrNull(decodeTold(raw));
      if (told === null) return;
      switch (told.method) {
        case "thread/realtime/sdp":
          Deferred.doneUnsafe(answer, Effect.succeed(told.params.sdp));
          break;
        case "turn/started":
          server.ask(
            "turn/interrupt",
            { threadId: thread, turnId: told.params.turn.id },
            () => undefined,
          );
          break;
        case "thread/realtime/error":
          end(refusalOf(told.params.message));
          break;
        case "thread/realtime/closed":
          Deferred.doneUnsafe(closed, Effect.void);
          end(codexFailed("unavailable", "The live voice ended by itself"));
      }
    },
    onEnded: () => {
      Deferred.doneUnsafe(closed, Effect.void);
      end(codexFailed("unavailable", "Codex ended by itself"));
    },
  });
  const beside = besideCall(server.config);
  if (Option.isNone(beside)) {
    return yield* codexFailed("unavailable", "The account's provider says no address for a call");
  }
  thread = yield* readyInTime(
    plainThread(server, {
      cwd: own.empty,
      model,
      instructions: "",
      ...(beside.value !== null && {
        config: { experimental_realtime_ws_base_url: beside.value },
      }),
    }),
  );
  const take = Effect.fn("CodexEars.take")(function* (call: Parameters<ReadyEars["take"]>[0]) {
    // Before the call is asked for: one given up on while Codex says nothing ends too.
    yield* Effect.addFinalizer(() => {
      server.ask("thread/realtime/stop", { threadId: thread }, () => undefined);
      return Deferred.await(closed).pipe(Effect.timeoutOption(STOP_BUDGET));
    });
    yield* server.request(
      "thread/realtime/start",
      {
        threadId: thread,
        version: "v3",
        // The only one a call takes: what it says is never played.
        outputModality: "audio",
        includeStartupContext: false,
        clientManagedHandoffs: true,
        delegationAckFiller: false,
        prompt: call.prompt,
        initialItems: [{ role: "developer", text: call.vocabulary }],
        transport: { type: "webrtc", sdp: call.offer },
      },
      Option.some,
    );
    return {
      answer: yield* Deferred.await(answer).pipe(
        Effect.timeoutOrElse({
          duration: ANSWER_BUDGET,
          orElse: () => Effect.fail(codexFailed("unavailable", "The live voice did not answer")),
        }),
      ),
      ended: Deferred.await(ended),
    };
  });
  return { take, gone: Deferred.isDone(ended) };
});

/** Codex's live voice, with `model` for the turns it begins and never gets to finish. */
export const codexEars = (input: {
  readonly launch: Effect.Effect<HarnessLaunch, ScreenModelFailed>;
  readonly model: string;
  readonly folder: string;
}): ScreenEars => ({
  open: Effect.flatMap(input.launch, (launch) => open(launch, input.model, input.folder)),
});
