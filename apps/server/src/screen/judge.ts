// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  SCREEN_JUDGES,
  type ScreenClientFrame,
  type ScreenMeaning,
  type ScreenMoment,
  type ScreenServerFrame,
} from "@j3-bots/contracts";
import { renderScreenHeard, SCREEN_JUDGE_INSTRUCTIONS, SCREEN_JUDGE_READY } from "@j3-bots/prompts";
import { ScreenModelFailed } from "@j3-bots/screen-models";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import type { ScreenAccount } from "./accounts.ts";
import { type Aside, makeAside } from "./aside.ts";

/** How many of what they said one conversation judges. */
const TURNS = 60;

/** How long what they said may wait for its meaning, which most often takes a second: the bot may be held until then. */
const WITHIN = Duration.seconds(2.5);

type Heard = Extract<ScreenClientFrame, { readonly type: "heard" }>;

/** What is answered for words the model did not judge: with none since a question showed, it still stands. */
const unjudged = ({ said }: Heard): ScreenMeaning => ({ _tag: said === "" ? "wait" : "other" });

/** What may be answered at each moment, but for a press, which names a thing. */
const ANSWERS: Readonly<
  Record<ScreenMoment["_tag"], ReadonlySet<Exclude<ScreenMeaning["_tag"], "press">>>
> = {
  question: new Set(["yes", "no", "other", "wait"]),
  step: new Set(["yes", "no", "other", "wait"]),
  busy: new Set(["stop", "wait"]),
  free: new Set(["stop", "other", "wait"]),
};

/** What the model answered of `heard`, with that many `names`; null for what makes no sense there. */
const meaningOf = (reply: string, { moment }: Heard, names: number): ScreenMeaning | null => {
  // Its last line: now and then it reasons before that, unasked.
  const line = reply.trim().split("\n").at(-1) ?? "";
  const [, word = "", nth] = /^[\s`]*([a-z]+)(?: +(\d{1,3}))?[\s`.]*$/i.exec(line) ?? [];
  const said = word.toLowerCase();
  if (said === "press") {
    const at = Number(nth ?? 0) - 1;
    return moment._tag === "free" && at >= 0 && at < names ? { _tag: "press", nth: at } : null;
  }
  const answer = [...ANSWERS[moment._tag]].find((each) => each === said);
  return answer === undefined ? null : { _tag: answer };
};

/**
 * Says what the person's words mean for what is on their screen, as they say
 * them (decision 0195): the bot's own model, in conversations of their own
 * and on words alone, answers in about a second. Two of them, so that what
 * they go on to say is judged while what they said before still is.
 */
export const makeJudge = Effect.fn("ScreenJudge.make")(function* (
  send: (frame: ScreenServerFrame) => Effect.Effect<void>,
) {
  const scope = yield* Effect.scope;
  /** What can be pressed, as the app told it last. */
  let names: ReadonlyArray<string> = [];
  const judges: ReadonlyArray<{
    readonly aside: Aside;
    /** The names this one was told last; null when it was told none. */
    told: ReadonlyArray<string> | null;
    busy: boolean;
  }> = yield* Effect.replicateEffect(
    Effect.map(
      makeAside({
        instructions: SCREEN_JUDGE_INSTRUCTIONS,
        turns: TURNS,
        warms: SCREEN_JUDGE_READY,
      }),
      (aside) => ({ aside, told: null, busy: false }),
    ),
    SCREEN_JUDGES,
  );

  const judge = Effect.fn("ScreenJudge.judge")(
    function* (by: (typeof judges)[number], account: ScreenAccount, heard: Heard) {
      const now = names;
      let asked = false;
      const reply = yield* by.aside
        .turn(account, (isFirst) => {
          asked = true;
          if (isFirst) by.told = null;
          // Only a press needs them.
          const tells = heard.moment._tag === "free" && by.told !== now;
          if (tells) by.told = now;
          return {
            text: renderScreenHeard({ ...heard, names: tells ? now : null }),
            picture: null,
            speech: null,
          };
        })
        .pipe(
          Stream.mkString,
          Effect.timeoutOrElse({
            duration: WITHIN,
            // One that is still opening is left to: the words after these find it ready.
            orElse: () =>
              (asked ? by.aside.leave : Effect.void).pipe(
                Effect.andThen(
                  Effect.fail(
                    new ScreenModelFailed({ reason: "unavailable", detail: "Not in time" }),
                  ),
                ),
              ),
          }),
        );
      return meaningOf(reply, heard, now.length) ?? unjudged(heard);
    },
    (judged, _by, _account, heard) =>
      Effect.catchTag(judged, "ScreenModelFailed", ({ reason, detail }) =>
        Effect.logWarning("What a person said at their screen was not judged").pipe(
          Effect.annotateLogs({ reason, detail }),
          Effect.as(unjudged(heard)),
        ),
      ),
  );

  return {
    /** Readies the conversations, for the first words to be judged as soon as any. */
    ready: (account: ScreenAccount) =>
      Effect.forEach(judges, ({ aside }) => aside.ready(account), { discard: true }),
    /** Answers `heard` with what it means. */
    of: Effect.fn("ScreenJudge.of")(function* (account: ScreenAccount, heard: Heard) {
      if (heard.names !== null) ({ names } = heard);
      const by = judges.find(({ busy }) => !busy);
      const answer = (meaning: ScreenMeaning) => send({ type: "judged", id: heard.id, meaning });
      if (by === undefined) return yield* answer(unjudged(heard));
      by.busy = true;
      yield* judge(by, account, heard).pipe(
        Effect.ensuring(Effect.sync(() => (by.busy = false))),
        Effect.flatMap(answer),
        // The next is opened as soon as this one served, and not as they speak.
        Effect.andThen(by.aside.ready(account)),
        Effect.forkIn(scope),
      );
    }),
  };
});
