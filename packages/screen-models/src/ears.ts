// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import { type AppServer, type CodexConfig, codexFailed, openThread } from "./appServer.ts";
import type { ReadyEars, ScreenEars, ScreenModelFailed } from "./model.ts";

/**
 * Codex's live voice as ears alone (decision 0195): a call between the page
 * that has the microphone and the service, which Codex sets up with the
 * account and the endpoint of its home. The sound goes straight from the page
 * to the service, and the words come straight back to it; only the call's
 * offer and answer pass through here. It is a thread of its own, on the app
 * server the account's conversations share.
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
/**
 * How long a stopped call gets to end before its thread is left. Codex ends
 * one the service has not answered yet only once it does (**Verified** on
 * 0.178.0). One that takes longer ends at the latest with its process, which
 * others may be on: it takes nothing new, and ends as the last of them leaves.
 */
const STOP_BUDGET = "10 seconds";
/** How long after its end a turn for the last it heard may still begin, which nobody would stop once the thread is left. */
const LAST_TURN = "1 second";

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
  server: AppServer,
  model: string,
): Effect.fn.Return<ReadyEars, ScreenModelFailed, Scope.Scope> {
  const answer = yield* Deferred.make<string, ScreenModelFailed>();
  const ended = yield* Deferred.make<never, ScreenModelFailed>();
  const closed = yield* Deferred.make<void>();
  let isTaken = false;
  const end = (failure: ScreenModelFailed) => {
    Deferred.doneUnsafe(answer, Effect.fail(failure));
    Deferred.doneUnsafe(ended, Effect.fail(failure));
  };
  const thread = yield* openThread(server, {
    model,
    instructions: "",
    settings: (config) =>
      Option.match(besideCall(config), {
        onNone: () =>
          Effect.fail(
            codexFailed("unavailable", "The account's provider says no address for a call"),
          ),
        onSome: (address) =>
          Effect.succeed(address === null ? {} : { experimental_realtime_ws_base_url: address }),
      }),
    onTold: (raw) => {
      const told = Option.getOrNull(decodeTold(raw));
      if (told === null) return;
      switch (told.method) {
        case "thread/realtime/sdp":
          Deferred.doneUnsafe(answer, Effect.succeed(told.params.sdp));
          break;
        case "turn/started":
          thread.ask("turn/interrupt", { turnId: told.params.turn.id });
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
  // As the thread is left, and not as the call ends: whoever is told that nobody hears waits for that.
  yield* Effect.addFinalizer(() =>
    isTaken
      ? Deferred.await(closed).pipe(
          Effect.timeoutOrElse({ duration: STOP_BUDGET, orElse: () => Effect.sync(server.spend) }),
          Effect.andThen(Effect.sleep(LAST_TURN)),
        )
      : Effect.void,
  );
  const take = Effect.fn("CodexEars.take")(function* (call: Parameters<ReadyEars["take"]>[0]) {
    isTaken = true;
    // Before the call is asked for: one given up on while Codex says nothing ends too.
    yield* Effect.addFinalizer(() => Effect.sync(() => thread.ask("thread/realtime/stop", {})));
    yield* thread.request(
      "thread/realtime/start",
      {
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
  readonly server: Effect.Effect<AppServer, ScreenModelFailed, Scope.Scope>;
  readonly model: string;
}): ScreenEars => ({
  open: Effect.flatMap(input.server, (server) => open(server, input.model)),
});
