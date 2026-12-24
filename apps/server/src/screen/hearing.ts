// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  CLOUD_PROVIDER_NAMES,
  MAX_SCREEN_REQUEST_LENGTH,
  type ProviderId,
  type ScreenClientFrame,
  type ScreenHearing,
  type ScreenListenId,
  type ScreenServerFrame,
} from "@j3-bots/contracts";
import {
  renderEarsPrompt,
  renderEarsVocabulary,
  SCREEN_PHRASE_INSTRUCTIONS,
} from "@j3-bots/prompts";
import { type ReadyEars, type ScreenEars, ScreenModelFailed } from "@j3-bots/screen-models";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FiberHandle from "effect/FiberHandle";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import type { Voice } from "../voice/Voice.ts";
import type { ScreenAccount } from "./accounts.ts";
import { makeAside } from "./aside.ts";

/** How long an account has to take a call. The slowest seen took 10.4 s, with the page's own part. */
const TAKES_WITHIN = Duration.seconds(12);
/** How many phrases one conversation writes down. */
const PHRASES = 12;

type Listen = Extract<ScreenClientFrame, { readonly type: "listen" }>;
type Phrase = Extract<ScreenClientFrame, { readonly type: "phrase" }>;

/** An account's ears, on their way to be ready or already so. */
interface Seat {
  readonly on: ProviderId;
  readonly scope: Scope.Closeable;
  readonly opening: Fiber.Fiber<Exit.Exit<ReadyEars, ScreenModelFailed>>;
}

/**
 * What hears a person who speaks to a bot on their screen (decision 0195). An
 * account with a live voice gives the page a call to it, whichever account the
 * bot runs on: the words then go to the page without passing through here.
 * Where there is none, the page sends each phrase as a recording, which
 * dictation's provider writes down, or an account whose model takes sound.
 */
export const makeHearing = Effect.fn("ScreenHearing.make")(function* (input: {
  /** The accounts that could hear now, best first. */
  readonly accounts: Effect.Effect<ReadonlyArray<ScreenAccount>>;
  readonly voice: Voice["Service"];
  readonly send: (frame: ScreenServerFrame) => Effect.Effect<void>;
}) {
  const { voice, send } = input;
  const seats = yield* Scope.fork(yield* Effect.scope);
  const calls = yield* FiberHandle.make<void, never>();
  const phrases = yield* Queue.unbounded<Phrase>();
  /** The accounts that did not take a call, or lost it, the latest last: the others go first. */
  const silent = new Set<ProviderId>();
  const writer = yield* makeAside({ instructions: SCREEN_PHRASE_INSTRUCTIONS, turns: PHRASES });

  const deaf =
    (id: ScreenListenId) =>
    ({ reason, detail }: ScreenModelFailed) =>
      Effect.logWarning("A person at their screen is not heard").pipe(
        Effect.annotateLogs({ reason, detail }),
        Effect.andThen(send({ type: "deaf", id, reason })),
      );
  const noAnswer = new ScreenModelFailed({ reason: "unavailable", detail: "No call in time" });
  const nobody = new ScreenModelFailed({ reason: "unavailable", detail: "No account hears" });

  /** The account that takes a call now, and its live voice. */
  const live = Effect.map(input.accounts, (accounts) => {
    const able = accounts.flatMap((account) => {
      const { ears } = account.model;
      return ears === null ? [] : [{ ...account, ears }];
    });
    const heard = able.find(({ provider }) => !silent.has(provider.id));
    if (heard !== undefined) return heard;
    const [longest] = silent.intersection(new Set(able.map(({ provider }) => provider.id)));
    return able.find(({ provider }) => provider.id === longest) ?? null;
  });

  /** The ears for the next call, readied before it comes: the person waits for no process to start. */
  let next: Seat | null = null;
  const openSeat = Effect.fnUntraced(function* (on: ProviderId, ears: ScreenEars) {
    const scope = yield* Scope.fork(seats);
    const opening = yield* ears.open.pipe(Scope.provide(scope), Effect.exit, Effect.forkIn(scope));
    return { on, scope, opening } satisfies Seat;
  });
  const leave = ({ scope }: Seat) => Effect.forkIn(Scope.close(scope, Exit.void), seats);
  /** Whether a seat's ears were ready once and are there no more. */
  const isGone = ({ opening }: Seat) =>
    Effect.suspend(() => {
      const ready = opening.pollUnsafe();
      return ready !== undefined && Exit.isSuccess(ready) && Exit.isSuccess(ready.value)
        ? ready.value.value.gone
        : Effect.succeed(false);
    });
  const prepare = Effect.gen(function* () {
    const by = yield* live;
    if (next !== null && next.on === by?.provider.id && !(yield* isGone(next))) return;
    const before = next;
    next = by === null ? null : yield* openSeat(by.provider.id, by.ears);
    if (before !== null) yield* leave(before);
  });
  /** The ears of an account for one call: those that wait for it, unless they could not be readied. */
  const earsFor = Effect.fnUntraced(function* (on: ProviderId, ears: ScreenEars) {
    const take = (seat: Seat) =>
      Effect.andThen(
        Effect.addFinalizer(() => leave(seat)),
        Fiber.join(seat.opening),
      );
    if (next?.on === on) {
      const waiting = next;
      next = null;
      const ready = yield* take(waiting);
      if (Exit.isSuccess(ready) && !(yield* ready.value.gone)) return ready.value;
    }
    return yield* yield* Effect.flatMap(openSeat(on, ears), take);
  });

  const hear = Effect.fn("ScreenHearing.hear")(
    function* ({ id, offer, language }: Listen) {
      const by = yield* live;
      if (by === null) return yield* nobody;
      const { provider, ears } = by;
      const call = {
        offer,
        prompt: renderEarsPrompt(language),
        vocabulary: renderEarsVocabulary(language, []),
      };
      return yield* earsFor(provider.id, ears).pipe(
        Effect.flatMap(({ take }) => take(call)),
        Effect.timeoutOrElse({ duration: TAKES_WITHIN, orElse: () => Effect.fail(noAnswer) }),
        Effect.tap(({ answer }) => send({ type: "listening", id, account: provider.name, answer })),
        Effect.flatMap(({ ended }) => ended),
        Effect.tapError(() => {
          silent.delete(provider.id);
          silent.add(provider.id);
          return prepare;
        }),
      );
    },
    Effect.scoped,
    (heard, { id }) => Effect.catchTag(heard, "ScreenModelFailed", deaf(id)),
  );

  const wordsOf = Effect.fn("ScreenHearing.wordsOf")(function* (wav: Uint8Array) {
    if (Option.isSome(yield* voice.transcribesFiles)) {
      const words = yield* voice.transcribeFile({ _tag: "wav", bytes: wav });
      if (words._tag === "text") return words.text;
      if (words._tag === "silent") return "";
      return yield* new ScreenModelFailed({ reason: "unavailable", detail: "Dictation failed" });
    }
    const account = (yield* input.accounts).find(({ model }) => model.hears);
    if (account === undefined) return yield* nobody;
    const written = yield* Stream.mkString(
      writer.turn(account, () => ({ text: "", picture: null, speech: wav })),
    );
    // A dash alone is how it says there were none.
    return /\p{L}|\p{N}/u.test(written) ? written.trim() : "";
  });

  // One at a time, so the words come in the order they were said.
  yield* Queue.take(phrases).pipe(
    Effect.flatMap(({ id, wav }) =>
      wordsOf(wav).pipe(
        Effect.catchTag("ScreenModelFailed", (failure) => Effect.as(deaf(id)(failure), "")),
        Effect.flatMap((text) =>
          send({ type: "phrase", id, text: text.slice(0, MAX_SCREEN_REQUEST_LENGTH) }),
        ),
      ),
    ),
    Effect.forever,
    Effect.forkScoped,
  );

  return {
    /** What hears the person now, by its name. */
    hears: Effect.gen(function* () {
      const accounts = yield* input.accounts;
      const nameOf = (hears: (account: ScreenAccount) => boolean) =>
        accounts.find(hears)?.provider.name ?? null;
      return {
        live: (yield* live)?.provider.name ?? null,
        phrases: Option.match(yield* voice.transcribesFiles, {
          onSome: (provider) => CLOUD_PROVIDER_NAMES[provider],
          onNone: () => nameOf(({ model }) => model.hears),
        }),
      } satisfies ScreenHearing;
    }),
    /** The account that would take the person's call; null when none can. */
    live,
    /** Readies what would hear the person live, for their first call to be answered sooner. */
    prepare,
    /** Answers the page's call, in place of one there is. */
    listen: (call: Listen) => Effect.asVoid(FiberHandle.run(calls, hear(call))),
    /** Ends the call, which is not waited for. */
    unlisten: Effect.andThen(FiberHandle.run(calls, Effect.void), prepare),
    /** Has a recording written down, after those before it. */
    phrase: (phrase: Phrase) => Effect.asVoid(Queue.offer(phrases, phrase)),
  };
});
export type ScreenHears = Effect.Success<ReturnType<typeof makeHearing>>;
