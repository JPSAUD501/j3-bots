// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import { type BotId, ModelId, WorkStepId } from "@j3-bots/contracts";
import { Rooms } from "../rooms/Rooms.ts";
import {
  Engine,
  EventCursor,
  IdempotencyKey,
  type SessionId,
  type TurnId,
} from "@j3-bots/engine-t3";
import { TestEngineControl } from "@j3-bots/engine-t3/testing";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { Bots } from "../bots/Bots.ts";
import { BotStore } from "../bots/BotStore.ts";
import { EngineSessions } from "../bots/EngineSessions.ts";
import * as Domain from "../domain.ts";
import * as TestDomain from "../testing/domain.ts";
import {
  awaitEntry,
  command,
  concurrentTurns,
  conversation,
  createBot,
  createNewBot,
  delivery,
  deliveryIs,
  engineSession,
  eventually,
  finishRunning,
  flushed,
  gateSettled,
  mainSessionId,
  nextTurn,
  received,
  noticesOf,
  providerLists,
  readByAll,
  providerUses,
  sendToBot,
  timesSent,
  turnEnded,
  until,
} from "../testing/turns.ts";
import { BotTools } from "../tools/BotTools.ts";
import { BotStates } from "./BotStates.ts";
import { HeldQueues } from "./HeldQueues.ts";
import { Observer } from "./Observer.ts";
import { Pipeline } from "./Pipeline.ts";
import { recoveryBackoff, STALL_AFTER } from "./model.ts";
import { Stops } from "./Stops.ts";
import { WorkSteps } from "./WorkSteps.ts";

/** A running turn, and a second message sent into it as a steer. */
const steering = Effect.gen(function* () {
  const control = yield* TestEngineControl;
  const bot = yield* createBot("Ana");
  const session = yield* engineSession(bot.id);
  yield* sendToBot(bot.id, "Review the PR.");
  const turnId = yield* nextTurn(bot.id);
  const steer = yield* sendToBot(bot.id, "Also check the tests.");
  yield* flushed(bot.id);
  const sent = yield* received(session);
  assert.deepStrictEqual(sent[1]?.delivery, { _tag: "steer", turnId });
  return { control, bot, session, turnId, steer };
});

/** A step of the bot's work in a turn, as the engine reports one. */
const workIn = (sessionId: SessionId) =>
  Effect.fn(function* (turnId: TurnId, id: string) {
    const at = yield* DateTime.now;
    yield* (yield* TestEngineControl).step({
      sessionId,
      turnId,
      step: {
        id: WorkStepId.make(id),
        kind: "read",
        tool: null,
        label: "notes.md",
        status: "completed",
        startedAt: at,
        finishedAt: at,
      },
    });
  });

it.effect(
  "tells what last happened to a bot: asked work it ended, and a turn after a failure",
  () =>
    Effect.gen(function* () {
      const control = yield* TestEngineControl;
      const states = yield* BotStates;
      const bot = yield* createBot("Ana");
      const session = yield* engineSession(bot.id);
      const momentOf = Effect.map(
        states.standings([bot.id]),
        (all) => all.get(bot.id)?.moment ?? null,
      );
      const ends = (turnId: TurnId, outcome: Parameters<typeof control.finishTurn>[0]["outcome"]) =>
        Effect.gen(function* () {
          yield* control.finishTurn({ sessionId: session, turnId, outcome });
          yield* turnEnded(bot.id);
        });

      // Its opening only answered: nobody asked for it, and it did no work.
      const opened = yield* momentOf;
      assert.deepStrictEqual(
        opened?.finished && { asked: opened.finished.asked, worked: opened.finished.worked },
        { asked: false, worked: 0 },
      );

      yield* sendToBot(bot.id, "Review the PR.");
      const review = yield* nextTurn(bot.id);
      yield* workIn(session)(review, "step-1");
      yield* TestClock.adjust(Duration.minutes(12));
      yield* ends(review, { _tag: "completed" });
      const reviewed = yield* momentOf;
      assert.deepStrictEqual(
        reviewed?.finished && {
          asked: reviewed.finished.asked,
          worked: reviewed.finished.worked,
          count: reviewed.finished.count,
        },
        { asked: true, worked: 12 * 60, count: 1 },
      );
      assert.isNull(reviewed?.recovered);

      // A turn fails; the next one sets off again: the bot recovered.
      yield* sendToBot(bot.id, "And the tests.");
      const failing = yield* nextTurn(bot.id, review);
      yield* ends(failing, { _tag: "failed", failure: "provider-error", retryAt: null });
      yield* sendToBot(bot.id, "Try again.");
      const again = yield* nextTurn(bot.id, failing);
      const startedAgain = yield* DateTime.now;
      const recovering = yield* momentOf;
      assert.deepStrictEqual(recovering?.recovered, startedAgain);
      // Ended well, it only answered: the work it has done is still the review.
      yield* ends(again, { _tag: "completed" });
      const recovered = yield* momentOf;
      assert.deepStrictEqual(recovered?.recovered, startedAgain);
      assert.deepStrictEqual(
        recovered?.finished && {
          worked: recovered.finished.worked,
          count: recovered.finished.count,
        },
        { worked: 0, count: 1 },
      );
    }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("shows a message read once its turn works, and a steer once the turn took it first", () =>
  Effect.gen(function* () {
    const { control, bot, session, turnId, steer } = yield* steering;
    const [first] = (yield* conversation(bot.id)).filter((entry) => entry._tag === "message");
    assert.isDefined(first);
    // Its turn started: the bot has it, and has done nothing with it yet.
    // The steer is with the engine, riding that turn.
    assert.deepStrictEqual(yield* delivery(first.id), { _tag: "delivered" });
    assert.deepStrictEqual(yield* delivery(steer), { _tag: "delivered" });

    // The turn works before it took the steer: only the first was read.
    const work = workIn(session);
    yield* work(turnId, "step-1");
    yield* readByAll(first.id);
    yield* flushed(bot.id);
    assert.deepStrictEqual(yield* delivery(steer), { _tag: "delivered" });

    // Taken, the steer is read with the turn's next work.
    yield* control.readSteers({ sessionId: session, turnId });
    yield* flushed(bot.id);
    assert.deepStrictEqual(yield* delivery(steer), { _tag: "delivered" });
    yield* work(turnId, "step-2");
    yield* readByAll(steer);
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect(
  "shows the operator's room message read only once every member it woke worked on it",
  () =>
    Effect.gen(function* () {
      const ana = yield* createBot("Ana");
      const bia = yield* createBot("Bia");
      const room = yield* (yield* Rooms).create({
        commandId: command(),
        name: "Launch",
        members: [ana.id, bia.id],
      });
      const pipeline = yield* Pipeline;
      const message = yield* pipeline.sendMessage({
        commandId: command(),
        target: { _tag: "room", roomId: room.id },
        text: "Your status?",
        attachments: [],
        mentions: { _tag: "bots", ids: [ana.id, bia.id] },
      });
      yield* pipeline.dispatchPending;
      const anaTurn = yield* nextTurn(ana.id);
      const biaTurn = yield* nextTurn(bia.id);
      yield* deliveryIs(message, "delivered");

      yield* workIn(yield* engineSession(ana.id))(anaTurn, "step-1");
      yield* flushed(ana.id);
      assert.deepStrictEqual(yield* delivery(message), { _tag: "delivered" });
      yield* workIn(yield* engineSession(bia.id))(biaTurn, "step-1");
      yield* readByAll(message);
    }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("delivers a steer the turn read, with no turn after it", () =>
  Effect.gen(function* () {
    const { control, bot, session, turnId, steer } = yield* steering;
    yield* control.readSteers({ sessionId: session, turnId });
    // The bot answers both: no `undelivered` follow-up runs after its turn either.
    yield* finishRunning(bot.id);

    yield* deliveryIs(steer, "delivered");
    yield* turnEnded(bot.id);
    yield* flushed(bot.id);
    assert.lengthOf(yield* received(session), 2);
    assert.strictEqual(yield* timesSent(session, "Also check the tests."), 1);
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("delivers a steer the turn ended without reading in the follow-up turn", () =>
  Effect.gen(function* () {
    const { control, bot, session, turnId, steer } = yield* steering;
    yield* control.finishTurn({ sessionId: session, turnId, outcome: { _tag: "completed" } });

    const followUp = yield* nextTurn(bot.id, turnId);
    yield* deliveryIs(steer, "delivered");
    yield* control.finishTurn({
      sessionId: session,
      turnId: followUp,
      outcome: { _tag: "completed" },
    });
    yield* flushed(bot.id);
    // The engine ran it again on its own: nothing was sent twice.
    assert.strictEqual(yield* timesSent(session, "Also check the tests."), 1);
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("cancels a steer Stop dropped", () =>
  Effect.gen(function* () {
    const { bot, session, steer } = yield* steering;
    yield* (yield* Stops).stopBot({ commandId: command(), botId: bot.id });

    yield* deliveryIs(steer, "cancelled");
    yield* turnEnded(bot.id);
    yield* flushed(bot.id);
    assert.strictEqual(yield* timesSent(session, "Also check the tests."), 1);
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("reconciles a replaced history by its ids, applying each ended turn once", () =>
  Effect.gen(function* () {
    const control = yield* TestEngineControl;
    const firstRun = Effect.gen(function* () {
      const bot = yield* createBot("Ana");
      const session = yield* engineSession(bot.id);
      yield* sendToBot(bot.id, "Plan the release.");
      const done = yield* nextTurn(bot.id);
      yield* control.finishTurn({
        sessionId: session,
        turnId: done,
        outcome: { _tag: "completed" },
      });
      // A user turn that said nothing is followed up once, by J3 Bots.
      const followUp = yield* nextTurn(bot.id, done);
      yield* control.finishTurn({
        sessionId: session,
        turnId: followUp,
        outcome: { _tag: "completed" },
      });
      yield* turnEnded(bot.id);
      yield* flushed(bot.id);

      const message = yield* sendToBot(bot.id, "Cut the branch.");
      const running = yield* nextTurn(bot.id, followUp);
      yield* deliveryIs(message, "delivered");
      return { bot, session, running };
    });
    const { bot, session, running } = yield* firstRun.pipe(Effect.provide(Domain.layer));

    // While the server is down the turn works and fails, background work starts
    // a turn of its own, and the engine forgets the history the server's cursor names.
    const at = yield* DateTime.now;
    yield* control.step({
      sessionId: session,
      turnId: running,
      step: {
        id: WorkStepId.make("step-1"),
        kind: "command",
        tool: null,
        label: "git switch -c release",
        status: "completed",
        startedAt: at,
        finishedAt: at,
      },
    });
    yield* control.finishTurn({
      sessionId: session,
      turnId: running,
      outcome: { _tag: "failed", failure: "provider-error", retryAt: null },
    });
    const ownTurn = yield* control.startEngineTurn(session);
    yield* control.pruneHistory(session);

    yield* Effect.gen(function* () {
      yield* until(
        (yield* BotStates).of(bot.id).pipe(Effect.map((state) => state._tag === "thinking")),
      );
      const failed = { _tag: "turn-failed", failure: "provider-error" } as const;
      const entries = yield* eventually(
        conversation(bot.id).pipe(
          Effect.map((all) =>
            all.some((entry) => entry._tag === "notice" && entry.notice._tag === failed._tag)
              ? Option.some(all)
              : Option.none(),
          ),
        ),
      );
      // The replacement listed every ended turn again: each was applied once.
      assert.deepStrictEqual(
        entries.flatMap((entry) => (entry._tag === "notice" ? [entry.notice] : [])),
        [{ _tag: "undelivered" }, failed],
      );
      const folds = entries.flatMap((entry) => (entry._tag === "work-fold" ? [entry] : []));
      assert.strictEqual(folds.length, 1);
      assert.strictEqual(folds[0]?.stepCount, 1);
      assert.strictEqual(folds[0]?.status._tag === "finished" && folds[0].status.ending, "failed");
      yield* control.finishTurn({
        sessionId: session,
        turnId: ownTurn,
        outcome: { _tag: "completed" },
      });
      yield* turnEnded(bot.id);
      yield* gateSettled(bot.id);
    }).pipe(Effect.provide(Domain.layer));
  }).pipe(Effect.provide(Layer.fresh(TestDomain.machine))),
);

// A delegated task, or a task the provider reports that the agent awaits,
// such as a Claude Code monitor it marked awaited: the turn reports it as
// `backgroundWork`.
it.effect("wakes the bot no more when its turn handed off to background work", () =>
  Effect.gen(function* () {
    const control = yield* TestEngineControl;
    const sql = yield* SqlClient.SqlClient;
    const bot = yield* createBot("Ana");
    const session = yield* engineSession(bot.id);
    yield* sendToBot(bot.id, "Watch the deploy.");
    const watching = yield* nextTurn(bot.id);
    yield* control.startBackgroundWork({ sessionId: session, turnId: watching });
    yield* control.finishTurn({
      sessionId: session,
      turnId: watching,
      outcome: { _tag: "completed" },
    });
    yield* turnEnded(bot.id);
    yield* flushed(bot.id);

    const closed = yield* sql<{ readonly closed_by: string | null }>`
      SELECT closed_by FROM dispatches WHERE engine_turn_id = ${watching}
    `;
    assert.deepStrictEqual(closed, [{ closed_by: "handoff" }]);
    assert.strictEqual((yield* received(session)).length, 1);
    assert.notInclude(yield* noticesOf(bot.id), "undelivered");
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("streams a fold's steps as they change, until its turn ends", () =>
  Effect.gen(function* () {
    const control = yield* TestEngineControl;
    const bot = yield* createBot("Ana");
    const session = yield* engineSession(bot.id);
    yield* sendToBot(bot.id, "Run the tests.");
    const turnId = yield* nextTurn(bot.id);
    const startedAt = yield* DateTime.now;
    const running = {
      id: WorkStepId.make("step-1"),
      kind: "command",
      tool: null,
      label: "pnpm test",
      status: "running",
      startedAt,
      finishedAt: null,
    } as const;
    yield* control.step({ sessionId: session, turnId, step: running });
    const fold = yield* awaitEntry(bot.id, "work-fold");

    const following = yield* (yield* WorkSteps)
      .follow(fold.id)
      .pipe(Stream.runCollect, Effect.forkChild({ startImmediately: true }));
    yield* TestClock.adjust("30 seconds");
    const finishedAt = yield* DateTime.now;
    yield* control.step({
      sessionId: session,
      turnId,
      step: { ...running, status: "completed", finishedAt },
    });
    yield* control.finishTurn({ sessionId: session, turnId, outcome: { _tag: "completed" } });

    // The stream ends with the turn; the step's last state is its result.
    const frames = yield* Fiber.join(following);
    const last = frames
      .flatMap((frame) => (frame._tag === "snapshot" ? frame.steps : [frame.step]))
      .at(-1);
    assert.strictEqual(last?.status, "completed");
    assert.isTrue(
      last !== undefined &&
        last.finishedAt !== null &&
        DateTime.Equivalence(last.finishedAt, finishedAt),
    );
    yield* until(
      awaitEntry(bot.id, "work-fold").pipe(Effect.map((found) => found.status._tag === "finished")),
    );
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("counts each of the fold's steps once, however often it is written", () =>
  Effect.gen(function* () {
    const control = yield* TestEngineControl;
    const bot = yield* createBot("Ana");
    const session = yield* engineSession(bot.id);
    yield* sendToBot(bot.id, "Find me a mouse.");
    const turnId = yield* nextTurn(bot.id);
    const browse = (n: number, status: "running" | "completed" = "completed") =>
      Effect.gen(function* () {
        const at = yield* DateTime.now;
        yield* control.step({
          sessionId: session,
          turnId,
          step: {
            id: WorkStepId.make(`browse-${n}`),
            kind: "tool",
            tool: "browser",
            browser: { action: "look" },
            label: "Used the browser",
            status,
            startedAt: at,
            finishedAt: status === "running" ? null : at,
          },
        });
        yield* TestClock.adjust("1 second");
      });
    yield* browse(1);
    // A step written again as it ends is the same step: it counts once.
    yield* browse(2, "running");
    yield* browse(2);
    yield* browse(3);
    yield* until(awaitEntry(bot.id, "work-fold").pipe(Effect.map((fold) => fold.stepCount === 3)));
    yield* control.finishTurn({ sessionId: session, turnId, outcome: { _tag: "completed" } });
    yield* turnEnded(bot.id);
  }).pipe(Effect.provide(TestDomain.layer)),
);

const usageLimit = (at: DateTime.Utc) =>
  ({
    outcome: {
      _tag: "failed",
      failure: "usage-limit",
      retryAt: DateTime.addDuration(at, Duration.hours(1)),
    },
    continuation: { resumesAt: DateTime.addDuration(at, Duration.hours(1)) },
  }) as const;

it.effect("settles a steer the engine dropped after its send's reply was lost", () =>
  Effect.gen(function* () {
    const control = yield* TestEngineControl;
    const bot = yield* createBot("Ana");
    const session = yield* engineSession(bot.id);
    yield* sendToBot(bot.id, "Review the PR.");
    yield* nextTurn(bot.id);

    const sending = yield* control.holdNext("dispatch");
    const steer = yield* sendToBot(bot.id, "Also check the tests.");
    yield* sending.entered;
    yield* control.loseNextReply;
    yield* sending.release;
    yield* gateSettled(bot.id);

    // Stopped from the engine's own console: the drop names the turn the
    // steer was to ride, which the lost reply never did. No Stop of the
    // server's covers it, so it did not reach the bot, visibly.
    yield* (yield* Engine).stop({ key: IdempotencyKey.make("console-stop"), sessionId: session });
    yield* deliveryIs(steer, "failed");
    yield* turnEnded(bot.id);
    yield* flushed(bot.id);
    assert.strictEqual(yield* timesSent(session, "Also check the tests."), 1);
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect(
  "leaves a steer open when the turn it rides says it is done, and cancels it on Stop",
  () =>
    Effect.gen(function* () {
      const { control, bot, session, turnId, steer } = yield* steering;
      const args = { text: "The review is done.", done: true };
      yield* control.toolCall({
        sessionId: session,
        turnId,
        tool: "say",
        input: args,
        recorded: "now",
      });
      const reply = yield* (yield* BotTools).call({
        requestId: "call-1",
        sessionId: session,
        tool: "say",
        arguments: args,
      });
      assert.strictEqual(reply._tag, "result");

      // `done` closed the turn's own delivery; the steer had not been read.
      yield* (yield* Stops).stopBot({ commandId: command(), botId: bot.id });
      yield* deliveryIs(steer, "cancelled");
      yield* turnEnded(bot.id);
    }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("follows a usage-limit continuation to the turn that resumes it", () =>
  Effect.gen(function* () {
    const control = yield* TestEngineControl;
    const states = yield* BotStates;
    const bot = yield* createBot("Ana");
    const session = yield* engineSession(bot.id);
    const message = yield* sendToBot(bot.id, "Translate the docs.");
    const first = yield* nextTurn(bot.id);
    yield* control.finishTurn({
      sessionId: session,
      turnId: first,
      ...usageLimit(yield* DateTime.now),
    });
    yield* until(states.of(bot.id).pipe(Effect.map((state) => state._tag === "blocked")));

    const resumed = yield* control.resumeContinuation({ sessionId: session, turnId: first });
    yield* nextTurn(bot.id, first);
    yield* control.finishTurn({
      sessionId: session,
      turnId: resumed,
      outcome: { _tag: "completed" },
    });
    // The chain delivered the message; the limit it waited on was no failure.
    const followUp = yield* nextTurn(bot.id, resumed);
    yield* deliveryIs(message, "delivered");
    yield* control.finishTurn({
      sessionId: session,
      turnId: followUp,
      outcome: { _tag: "completed" },
    });
    yield* turnEnded(bot.id);
    assert.notInclude(yield* noticesOf(bot.id), "turn-failed");
  }).pipe(Effect.provide(TestDomain.layer)),
);

/**
 * A bot whose turn met Codex's limit on a business workspace: its week spent
 * until four minutes from now, its credits until the month ends. The error's
 * reset is the latest of every spent window, the credits' included, and the
 * engine armed its continuation for it.
 */
const spentWeek = Effect.gen(function* () {
  const control = yield* TestEngineControl;
  const states = yield* BotStates;
  const bot = yield* createBot("Ana");
  const session = yield* engineSession(bot.id);
  const now = yield* DateTime.now;
  const weeklyResets = DateTime.addDuration(now, Duration.minutes(4));
  const monthEnds = DateTime.addDuration(now, Duration.days(21));
  const providerId = TestDomain.DEFAULT_MODEL.providerId;
  yield* providerUses(providerId, [
    { label: "Session", usedPercent: 0, resetsAt: null, kind: "five-hour" },
    { label: "Weekly", usedPercent: 100, resetsAt: weeklyResets, kind: "weekly" },
    { label: "Credits", usedPercent: 100, resetsAt: monthEnds, kind: "credits" },
  ]);
  const message = yield* sendToBot(bot.id, "Translate the docs.");
  const first = yield* nextTurn(bot.id);
  yield* control.finishTurn({
    sessionId: session,
    turnId: first,
    outcome: { _tag: "failed", failure: "usage-limit", retryAt: monthEnds },
    continuation: { resumesAt: monthEnds },
  });
  const blocked = yield* eventually(
    states
      .of(bot.id)
      .pipe(
        Effect.map((state) =>
          state._tag === "blocked" && state.retryAt !== null ? Option.some(state) : Option.none(),
        ),
      ),
  );
  return { control, bot, session, message, first, providerId, weeklyResets, monthEnds, blocked };
});

/** The continuation of `first` runs, delivers the message, and the bot goes idle with no failure. */
const goesOn = Effect.fn(function* ({
  control,
  bot,
  session,
  message,
  first,
}: Effect.Success<typeof spentWeek>) {
  const resumed = yield* nextTurn(bot.id, first);
  assert.deepStrictEqual(
    (yield* control.continuedAfterLimit).map((continued) => continued.answer),
    ["started"],
  );
  yield* control.finishTurn({
    sessionId: session,
    turnId: resumed,
    outcome: { _tag: "completed" },
  });
  const followUp = yield* nextTurn(bot.id, resumed);
  yield* deliveryIs(message, "delivered");
  yield* control.finishTurn({
    sessionId: session,
    turnId: followUp,
    outcome: { _tag: "completed" },
  });
  yield* turnEnded(bot.id);
  assert.notInclude(yield* noticesOf(bot.id), "turn-failed");
});

it.effect("goes on when the spent limit resets, before the later reset the engine waits for", () =>
  Effect.gen(function* () {
    const spent = yield* spentWeek;
    assert.isTrue(
      DateTime.Equivalence(spent.blocked.retryAt ?? spent.monthEnds, spent.weeklyResets),
    );
    assert.strictEqual(spent.blocked.limit, "weekly");

    yield* TestClock.adjust(Duration.minutes(4));
    yield* goesOn(spent);
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("goes on at the reset it read once the windows no longer show the spent limit", () =>
  Effect.gen(function* () {
    const spent = yield* spentWeek;
    const sql = yield* SqlClient.SqlClient;
    yield* until(
      sql<{ readonly kept: number }>`
        SELECT COUNT(*) AS kept FROM turns
        WHERE engine_turn_id = ${spent.first} AND limit_resets_at IS NOT NULL
      `.pipe(
        Effect.orDie,
        Effect.map(([row]) => row?.kept === 1),
      ),
    );
    // A report after the week renewed: the week has room again, the credits none.
    yield* providerUses(spent.providerId, [
      { label: "Session", usedPercent: 0, resetsAt: null, kind: "five-hour" },
      {
        label: "Weekly",
        usedPercent: 0,
        resetsAt: DateTime.addDuration(spent.weeklyResets, Duration.days(7)),
        kind: "weekly",
      },
      { label: "Credits", usedPercent: 100, resetsAt: spent.monthEnds, kind: "credits" },
    ]);
    const states = yield* BotStates;
    const still = yield* states.of(spent.bot.id);
    assert.isTrue(
      still._tag === "blocked" &&
        still.limit === "weekly" &&
        still.retryAt !== null &&
        DateTime.Equivalence(still.retryAt, spent.weeklyResets),
    );

    yield* TestClock.adjust(Duration.minutes(4));
    yield* goesOn(spent);
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("settles a turn whose continuation the engine dropped, with a retryable notice", () =>
  Effect.gen(function* () {
    const control = yield* TestEngineControl;
    const bot = yield* createBot("Ana");
    const session = yield* engineSession(bot.id);
    yield* sendToBot(bot.id, "Translate the docs.");
    const first = yield* nextTurn(bot.id);
    yield* control.finishTurn({
      sessionId: session,
      turnId: first,
      ...usageLimit(yield* DateTime.now),
    });
    yield* turnEnded(bot.id);

    yield* control.dropContinuation({ sessionId: session, turnId: first });
    const notice = yield* awaitEntry(bot.id, "notice");
    assert.deepStrictEqual(notice.notice, { _tag: "turn-failed", failure: "usage-limit" });
    assert.isTrue(notice.retryable);
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("ends a continuation's work when its turn fails before it starts", () =>
  Effect.gen(function* () {
    const control = yield* TestEngineControl;
    const states = yield* BotStates;
    const bot = yield* createBot("Ana");
    const session = yield* engineSession(bot.id);
    yield* sendToBot(bot.id, "Translate the docs.");
    const first = yield* nextTurn(bot.id);
    yield* control.finishTurn({
      sessionId: session,
      turnId: first,
      ...usageLimit(yield* DateTime.now),
    });
    yield* until(states.of(bot.id).pipe(Effect.map((state) => state._tag === "blocked")));

    yield* control.failNextStart({ sessionId: session, failure: "provider-error" });
    yield* control.resumeContinuation({ sessionId: session, turnId: first });
    const notice = yield* awaitEntry(bot.id, "notice");
    assert.deepStrictEqual(notice.notice, { _tag: "turn-failed", failure: "provider-error" });
    yield* until(states.of(bot.id).pipe(Effect.map((state) => state._tag === "idle")));
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect(
  "ends a continuation's work that failed before it started while the server was away",
  () =>
    Effect.gen(function* () {
      const control = yield* TestEngineControl;
      const firstRun = Effect.gen(function* () {
        const bot = yield* createBot("Ana");
        const session = yield* engineSession(bot.id);
        yield* sendToBot(bot.id, "Translate the docs.");
        const turnId = yield* nextTurn(bot.id);
        return { bot, session, turnId };
      });
      const { bot, session, turnId } = yield* firstRun.pipe(Effect.provide(Domain.layer));

      yield* control.finishTurn({ sessionId: session, turnId, ...usageLimit(yield* DateTime.now) });
      yield* control.failNextStart({ sessionId: session, failure: "provider-error" });
      yield* control.resumeContinuation({ sessionId: session, turnId });
      yield* control.pruneHistory(session);

      yield* Effect.gen(function* () {
        const notice = yield* awaitEntry(bot.id, "notice");
        assert.deepStrictEqual(notice.notice, { _tag: "turn-failed", failure: "provider-error" });
        yield* until(
          (yield* BotStates).of(bot.id).pipe(Effect.map((state) => state._tag === "idle")),
        );
      }).pipe(Effect.provide(Domain.layer));
    }).pipe(Effect.provide(Layer.fresh(TestDomain.machine))),
);

it.effect("sends the operator's message while a continuation is pending", () =>
  Effect.gen(function* () {
    const control = yield* TestEngineControl;
    const bot = yield* createBot("Ana");
    const session = yield* engineSession(bot.id);
    yield* sendToBot(bot.id, "Translate the docs.");
    const first = yield* nextTurn(bot.id);
    yield* control.finishTurn({
      sessionId: session,
      turnId: first,
      ...usageLimit(yield* DateTime.now),
    });
    yield* turnEnded(bot.id);

    const message = yield* sendToBot(bot.id, "Skip the appendix.");
    yield* nextTurn(bot.id, first);
    yield* deliveryIs(message, "delivered");
    const sent = (yield* control.dispatches(session)).filter((dispatch) =>
      dispatch.text.includes("Skip the appendix."),
    );
    assert.deepStrictEqual(
      sent.map((dispatch) => dispatch.delivery._tag),
      ["start"],
    );
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect(
  "keeps an answered card and follows a continuation when the whole transition happened offline",
  () =>
    Effect.gen(function* () {
      const control = yield* TestEngineControl;
      const engine = yield* Engine;
      const firstRun = Effect.gen(function* () {
        const bot = yield* createBot("Ana");
        const session = yield* engineSession(bot.id);
        const message = yield* sendToBot(bot.id, "Publish the package.");
        const turnId = yield* nextTurn(bot.id);
        const requestId = yield* control.openRequest({
          sessionId: session,
          turnId,
          request: {
            _tag: "secret",
            label: "npm token",
            reason: "To publish.",
            url: null,
            placeholder: null,
            fields: [],
            delivery: "reference",
          },
        });
        yield* awaitEntry(bot.id, "secret-request");
        return { bot, session, message, turnId, requestId };
      });
      const { bot, session, message, turnId, requestId } = yield* firstRun.pipe(
        Effect.provide(Domain.layer),
      );

      // While the server is down the operator answers in the engine's own
      // console, the turn hits its usage limit, the engine resumes it, and
      // the engine forgets the history the server's cursor names.
      yield* engine.respondSecret({
        sessionId: session,
        requestId,
        answer: { _tag: "provide", value: Redacted.make("npm_token") },
      });
      yield* control.finishTurn({ sessionId: session, turnId, ...usageLimit(yield* DateTime.now) });
      const resumed = yield* control.resumeContinuation({ sessionId: session, turnId });
      yield* control.finishTurn({
        sessionId: session,
        turnId: resumed,
        outcome: { _tag: "completed" },
      });
      yield* control.pruneHistory(session);

      yield* Effect.gen(function* () {
        const card = yield* awaitEntry(bot.id, "secret-request");
        yield* until(
          awaitEntry(bot.id, "secret-request").pipe(
            Effect.map((found) => found.status !== "pending"),
          ),
        );
        assert.strictEqual((yield* awaitEntry(bot.id, "secret-request")).status, "provided");
        assert.strictEqual(card.id, (yield* awaitEntry(bot.id, "secret-request")).id);
        // The continued turn is followed up once, as any turn that said nothing.
        const followUp = yield* nextTurn(bot.id, resumed);
        yield* deliveryIs(message, "delivered");
        yield* control.finishTurn({
          sessionId: session,
          turnId: followUp,
          outcome: { _tag: "completed" },
        });
        yield* turnEnded(bot.id);
        assert.notInclude(yield* noticesOf(bot.id), "turn-failed");
      }).pipe(Effect.provide(Domain.layer));
    }).pipe(Effect.provide(Layer.fresh(TestDomain.machine))),
);

it.effect("shows the newest running step of parallel steps, and a stall that activity ends", () =>
  Effect.gen(function* () {
    const control = yield* TestEngineControl;
    const states = yield* BotStates;
    const bot = yield* createBot("Ana");
    const session = yield* engineSession(bot.id);
    yield* sendToBot(bot.id, "Run the checks.");
    const turnId = yield* nextTurn(bot.id);
    // The turn thinks for two minutes before its steps.
    yield* TestClock.adjust(Duration.minutes(2));
    const at = yield* DateTime.now;
    const step = (
      id: string,
      label: string,
      status: "running" | "completed",
      kind: "command" | "search" = "command",
    ) =>
      control.step({
        sessionId: session,
        turnId,
        step: {
          id: WorkStepId.make(id),
          kind,
          tool: null,
          label,
          status,
          startedAt: at,
          finishedAt: status === "completed" ? at : null,
        },
      });
    // The step it is on, by kind and label.
    const activity = states
      .of(bot.id)
      .pipe(
        Effect.map((state) =>
          state._tag === "working" ? `${state.activityKind}: ${state.activity}` : undefined,
        ),
      );

    yield* step("tests", "npm test", "running");
    yield* step("todos", "TODO", "running", "search");
    yield* until(activity.pipe(Effect.map((now) => now === "search: TODO")));
    yield* step("todos", "TODO", "completed", "search");
    yield* until(activity.pipe(Effect.map((now) => now === "command: npm test")));

    // Quiet for longer than a stall takes, then a tool call: not stalled.
    yield* TestClock.adjust(Duration.sum(STALL_AFTER, Duration.minutes(1)));
    yield* until(
      states.of(bot.id).pipe(Effect.map((state) => state._tag === "working" && state.stalled)),
    );
    yield* control.toolCall({
      sessionId: session,
      turnId,
      tool: "say",
      input: { text: "Still running." },
      recorded: "now",
    });
    yield* until(
      states.of(bot.id).pipe(Effect.map((state) => state._tag === "working" && !state.stalled)),
    );
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("retries a held queue's resume whose reply was lost", () =>
  Effect.gen(function* () {
    const control = yield* TestEngineControl;
    const sql = yield* SqlClient.SqlClient;
    const bot = yield* createBot("Ana");
    const session = yield* engineSession(bot.id);
    yield* sendToBot(bot.id, "Build it.");
    yield* nextTurn(bot.id);
    yield* control.startEngineTurn(session);

    // The engine applies the resume, and its reply is lost.
    const resuming = yield* control.holdNext("resumeQueue");
    yield* control.holdQueue({ sessionId: session, heldAgainOnResume: false });
    yield* resuming.entered;
    yield* control.loseNextReply;
    yield* resuming.release;
    const resumed = sql<{ readonly n: number }>`
      SELECT COUNT(*) AS n FROM sessions
      WHERE queue_held_cursor IS NOT NULL AND queue_resumed_cursor = queue_held_cursor
    `.pipe(Effect.map(([row]) => (row?.n ?? 0) > 0));
    yield* gateSettled(bot.id);
    assert.isFalse(yield* resumed);

    // Once the backoff passes it is resumed again, which the engine applies once.
    yield* TestClock.adjust(recoveryBackoff(1));
    yield* (yield* HeldQueues).resumePending;
    assert.isTrue(yield* resumed);
  }).pipe(Effect.provide(TestDomain.layer)),
);

// The engine starts a requeued steer on the model it was sent with, and moves
// the session back to it (**Read** at bc0f04d, `Orchestrator.ts`,
// `queuedRunModelSelection`, L1077-1085).
it.effect(
  "brings the session back to the bot's model after a requeued steer ran on an older one",
  () =>
    Effect.gen(function* () {
      const control = yield* TestEngineControl;
      const { providerId, modelId } = TestDomain.DEFAULT_MODEL;
      const newer = { providerId, modelId: ModelId.make("sonnet") };
      yield* providerLists(providerId, [
        { id: modelId, name: "Claude Opus", efforts: [] },
        { id: newer.modelId, name: "Claude Sonnet", efforts: [] },
      ]);
      const { bot, session, turnId } = yield* steering;
      // The operator moves the bot to another model while the engine queues a
      // turn of its own behind the running one and holds its queue; the turn
      // ends without reading the steer, which joins the queue ahead of it.
      yield* (yield* Bots).update({
        commandId: command(),
        botId: bot.id,
        changes: { model: newer },
      });
      yield* control.startEngineTurn(session);
      yield* control.holdQueue({ sessionId: session, heldAgainOnResume: false });
      yield* control.finishTurn({ sessionId: session, turnId, outcome: { _tag: "completed" } });

      // J3 Bots aligns the session before it resumes the queue, whose first
      // turn, the steer's, runs on the model the steer was sent with.
      const steered = yield* nextTurn(bot.id, turnId);
      assert.deepStrictEqual(yield* control.sessionModel(session), TestDomain.DEFAULT_MODEL);
      yield* finishRunning(bot.id, turnId);
      const own = yield* nextTurn(bot.id, steered);
      yield* control.finishTurn({
        sessionId: session,
        turnId: own,
        outcome: { _tag: "completed" },
      });
      yield* turnEnded(bot.id);

      // Once it ends, the session is aligned again before anything else is sent.
      yield* until(
        control.sessionModel(session).pipe(Effect.map((model) => model.modelId === newer.modelId)),
      );
    }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("forgets a hold that the engine's replaced history no longer shows", () =>
  Effect.gen(function* () {
    const control = yield* TestEngineControl;
    const sql = yield* SqlClient.SqlClient;
    const holdOf = (botId: BotId) =>
      sql<{ readonly cursor: string | null }>`
        SELECT queue_held_cursor AS cursor FROM sessions WHERE bot_id = ${botId}
      `.pipe(Effect.map(([row]) => row?.cursor ?? null));

    const firstRun = Effect.gen(function* () {
      const bot = yield* createBot("Ana");
      const session = yield* engineSession(bot.id);
      yield* sendToBot(bot.id, "Build it.");
      const running = yield* nextTurn(bot.id);
      yield* control.startEngineTurn(session);

      // The engine holds the queue, and the server goes down while its
      // resume is still on the way.
      const resuming = yield* control.holdNext("resumeQueue");
      yield* control.holdQueue({ sessionId: session, heldAgainOnResume: false });
      yield* resuming.entered;
      const hold = yield* holdOf(bot.id);
      return { bot, session, running, hold };
    });
    const { bot, session, running, hold } = yield* firstRun.pipe(Effect.provide(Domain.layer));
    assert.isNotNull(hold);

    // Meanwhile the queue is resumed from elsewhere, and the engine forgets
    // the events that showed the hold.
    if (hold !== null) {
      yield* (yield* Engine).resumeQueue({ sessionId: session, hold: EventCursor.make(hold) });
    }
    yield* control.finishTurn({
      sessionId: session,
      turnId: running,
      outcome: { _tag: "completed" },
    });
    yield* control.pruneHistory(session);

    yield* Effect.gen(function* () {
      yield* nextTurn(bot.id, running);
      // The replacement shows nothing held: the hold recorded before is stale.
      assert.isNull(yield* holdOf(bot.id));
    }).pipe(Effect.provide(Domain.layer));
  }).pipe(Effect.provide(Layer.fresh(TestDomain.machine))),
);

it.effect("shows an event that cannot be applied once, and applies it when it can", () =>
  Effect.gen(function* () {
    const control = yield* TestEngineControl;
    const sql = yield* SqlClient.SqlClient;
    const bot = yield* createBot("Ana");
    const session = yield* engineSession(bot.id);
    yield* sendToBot(bot.id, "Run the checks.");
    const turnId = yield* nextTurn(bot.id);

    yield* sql`
      CREATE TRIGGER poison BEFORE INSERT ON work_steps BEGIN SELECT RAISE(ABORT, 'poison'); END
    `;
    const at = yield* DateTime.now;
    yield* control.step({
      sessionId: session,
      turnId,
      step: {
        id: WorkStepId.make("step-1"),
        kind: "command",
        tool: null,
        label: "npm test",
        status: "running",
        startedAt: at,
        finishedAt: null,
      },
    });
    const notice = yield* awaitEntry(bot.id, "notice");
    assert.deepStrictEqual(notice.notice, { _tag: "observation-failed" });

    // Read again on each reopening, and shown once.
    yield* TestClock.adjust(Duration.seconds(2));
    yield* TestClock.adjust(Duration.seconds(4));
    yield* sql`DROP TRIGGER poison`;
    yield* TestClock.adjust(Duration.seconds(8));
    yield* until(
      (yield* BotStates).of(bot.id).pipe(Effect.map((state) => state._tag === "working")),
    );
    assert.deepStrictEqual(yield* noticesOf(bot.id), ["observation-failed"]);
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("resumes a held queue when the resume before it hits a defect", () =>
  Effect.gen(function* () {
    const control = yield* TestEngineControl;
    const sql = yield* SqlClient.SqlClient;
    const ana = yield* createBot("Ana");
    yield* engineSession(ana.id);
    yield* flushed(ana.id);
    // A hold the engine never showed: resuming it is a bug the resumer must contain.
    yield* sql`UPDATE sessions SET queue_held_cursor = events_cursor WHERE bot_id = ${ana.id}`;

    const bia = yield* createBot("Bia");
    const session = yield* engineSession(bia.id);
    yield* sendToBot(bia.id, "Build it.");
    yield* nextTurn(bia.id);
    yield* control.startEngineTurn(session);
    yield* control.holdQueue({ sessionId: session, heldAgainOnResume: false });
    const resumed = sql<{ readonly n: number }>`
      SELECT COUNT(*) AS n FROM sessions
      WHERE bot_id = ${bia.id} AND queue_held_cursor IS NOT NULL
        AND queue_resumed_cursor = queue_held_cursor
    `.pipe(Effect.map(([row]) => (row?.n ?? 0) > 0));
    yield* until(
      sql<{ readonly n: number }>`
        SELECT COUNT(*) AS n FROM sessions
        WHERE bot_id = ${bia.id} AND queue_held_cursor IS NOT NULL
      `.pipe(Effect.map(([row]) => (row?.n ?? 0) > 0)),
    );

    yield* (yield* HeldQueues).resumePending;
    assert.isTrue(yield* resumed);
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("plans nothing into a session whose events could not be applied, and holds no slot", () =>
  Effect.gen(function* () {
    const control = yield* TestEngineControl;
    const sql = yield* SqlClient.SqlClient;
    yield* concurrentTurns(1);
    const ana = yield* createBot("Ana");
    const anaSession = yield* engineSession(ana.id);
    yield* flushed(ana.id);
    const bia = yield* createBot("Bia");
    yield* engineSession(bia.id);

    // A turn of Ana's own cannot be applied: what the server knows of her session is behind.
    // A trigger takes no bound values; the id is one the server generated.
    yield* sql.unsafe(`
      CREATE TRIGGER poison BEFORE INSERT ON turns
      WHEN NEW.session_id = (SELECT id FROM sessions WHERE bot_id = '${ana.id}')
      BEGIN SELECT RAISE(ABORT, 'poison'); END
    `);
    yield* control.startEngineTurn(anaSession);
    const notice = yield* awaitEntry(ana.id, "notice");
    assert.deepStrictEqual(notice.notice, { _tag: "observation-failed" });

    yield* sendToBot(ana.id, "Plan the sprint.");
    const message = yield* sendToBot(bia.id, "Review the budget.");
    yield* nextTurn(bia.id);
    yield* deliveryIs(message, "delivered");
    assert.strictEqual(yield* timesSent(anaSession, "Plan the sprint."), 0);
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect(
  "opens a session's stream again when the notice of an event it cannot apply fails too",
  () =>
    Effect.gen(function* () {
      const control = yield* TestEngineControl;
      const sql = yield* SqlClient.SqlClient;
      const bot = yield* createBot("Ana");
      const session = yield* engineSession(bot.id);
      yield* sendToBot(bot.id, "Run the checks.");
      const turnId = yield* nextTurn(bot.id);

      // The event cannot be applied, and neither can its notice.
      yield* sql`
      CREATE TRIGGER poison BEFORE INSERT ON work_steps BEGIN SELECT RAISE(ABORT, 'poison'); END
    `;
      yield* sql`
      CREATE TRIGGER mute BEFORE INSERT ON entries WHEN NEW.kind = 'notice'
      BEGIN SELECT RAISE(ABORT, 'mute'); END
    `;
      yield* control.step({
        sessionId: session,
        turnId,
        step: {
          id: WorkStepId.make("step-1"),
          kind: "command",
          tool: null,
          label: "npm test",
          status: "running",
          startedAt: yield* DateTime.now,
          finishedAt: null,
        },
      });
      // Waiters learn the stream ended only once it was handled.
      yield* (yield* Observer).synchronize(yield* mainSessionId(bot.id), session).pipe(Effect.flip);

      yield* sql`DROP TRIGGER poison`;
      yield* TestClock.adjust(Duration.seconds(2));
      yield* until(
        (yield* BotStates).of(bot.id).pipe(Effect.map((state) => state._tag === "working")),
      );
    }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("opens a session's stream again when opening it failed", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const bot = yield* Effect.gen(function* () {
      const created = yield* createBot("Ana");
      yield* engineSession(created.id);
      yield* flushed(created.id);
      return created;
    }).pipe(Effect.provide(Domain.layer));

    // While the server is down, its record of where the session stands is
    // damaged: the stream cannot be opened from it.
    const [stored] = yield* sql<{ readonly events_cursor: string }>`
      SELECT events_cursor FROM sessions WHERE bot_id = ${bot.id}
    `;
    yield* sql`UPDATE sessions SET events_cursor = '' WHERE bot_id = ${bot.id}`;

    yield* Effect.gen(function* () {
      yield* (yield* Observer).watch(yield* mainSessionId(bot.id));
      yield* sql`
        UPDATE sessions SET events_cursor = ${stored?.events_cursor ?? null} WHERE bot_id = ${bot.id}
      `;
      yield* TestClock.adjust(Duration.seconds(2));
      const message = yield* sendToBot(bot.id, "Plan the sprint.");
      yield* nextTurn(bot.id);
      yield* deliveryIs(message, "delivered");
    }).pipe(Effect.provide(Domain.layer));
  }).pipe(Effect.provide(Layer.fresh(TestDomain.machine))),
);

/** The status of the bot's `first-run` wake. */
const openingWake = (botId: BotId) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ readonly status: string }>`
      SELECT status FROM wakes
      WHERE bot_id = ${botId} AND json_extract(payload_json, '$._tag') = 'first-run'
    `.pipe(Effect.orDie);
    return rows.map((row) => row.status);
  });

const opening = (botId: BotId) =>
  Effect.gen(function* () {
    const found = yield* (yield* BotStore).find(botId);
    const { opening, openingStarted } = Option.getOrThrow(found).bot;
    return { opening, openingStarted };
  });

it.effect(
  "says a bot is opening from its first wake's wait until its first turn ends, started once its turn goes to the engine",
  () =>
    Effect.gen(function* () {
      const control = yield* TestEngineControl;
      // Created while the engine is down, so its opening waits for it.
      yield* control.setReachable(false);
      const bot = yield* createNewBot("Ana");
      assert.deepStrictEqual(yield* openingWake(bot.id), ["pending"]);
      assert.deepStrictEqual(yield* opening(bot.id), { opening: true, openingStarted: false });

      yield* control.setReachable(true);
      yield* (yield* EngineSessions).provision(bot.id);
      const session = yield* engineSession(bot.id);
      yield* flushed(bot.id);
      const turnId = yield* nextTurn(bot.id);
      assert.deepStrictEqual(yield* openingWake(bot.id), ["dispatched"]);
      assert.deepStrictEqual(yield* opening(bot.id), { opening: true, openingStarted: true });

      yield* control.finishTurn({ sessionId: session, turnId, outcome: { _tag: "completed" } });
      yield* turnEnded(bot.id);
      yield* until(
        opening(bot.id).pipe(Effect.map((still) => !still.opening && !still.openingStarted)),
      );
    }).pipe(Effect.provide(TestDomain.layer)),
);

// The work a turn handed off is part of its finished fold, not shown live.
it.effect("ends a fold's steps stream with its turn, though work it handed off still runs", () =>
  Effect.gen(function* () {
    const control = yield* TestEngineControl;
    const bot = yield* createBot("Ana");
    const session = yield* engineSession(bot.id);
    yield* sendToBot(bot.id, "Start the dev server.");
    const turnId = yield* nextTurn(bot.id);
    const at = yield* DateTime.now;
    yield* control.step({
      sessionId: session,
      turnId,
      step: {
        id: WorkStepId.make("step-1"),
        kind: "command",
        tool: null,
        label: "pnpm dev",
        status: "completed",
        startedAt: at,
        finishedAt: at,
      },
    });
    const fold = yield* awaitEntry(bot.id, "work-fold");
    const following = yield* (yield* WorkSteps)
      .follow(fold.id)
      .pipe(Stream.runCollect, Effect.forkChild({ startImmediately: true }));
    yield* control.startBackgroundWork({ sessionId: session, turnId });
    yield* control.finishTurn({ sessionId: session, turnId, outcome: { _tag: "completed" } });
    // Its steps change no more for whoever has the fold open: the stream ends.
    yield* Fiber.join(following);
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect(
  "closes the event stream of a session a send found archived from the engine's console",
  () =>
    Effect.gen(function* () {
      const control = yield* TestEngineControl;
      const bot = yield* createNewBot("Ana");
      yield* finishRunning(bot.id);
      yield* turnEnded(bot.id);
      const session = yield* engineSession(bot.id);
      assert.strictEqual(yield* control.openStreams(session), 1);

      // Archived there, its stream stays open with nothing more to say; the
      // send finds it gone, and the server records it lost.
      yield* control.archiveSession(session);
      yield* sendToBot(bot.id, "Book the venue.");
      yield* flushed(bot.id);
      yield* until(Effect.map(control.openStreams(session), (open) => open === 0));
    }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("ends a turn its lost session cut short where it was last seen working", () =>
  Effect.gen(function* () {
    const control = yield* TestEngineControl;
    const bot = yield* createBot("Ana");
    const session = yield* engineSession(bot.id);
    yield* sendToBot(bot.id, "Run the tests.");
    const turnId = yield* nextTurn(bot.id);
    yield* TestClock.adjust("30 seconds");
    const lastSeen = yield* DateTime.now;
    yield* control.step({
      sessionId: session,
      turnId,
      step: {
        id: WorkStepId.make("step-1"),
        kind: "command",
        tool: null,
        label: "pnpm test",
        status: "running",
        startedAt: lastSeen,
        finishedAt: null,
      },
    });
    yield* awaitEntry(bot.id, "work-fold");

    // The session is found gone long after, as at the end of an outage.
    yield* TestClock.adjust("15 minutes");
    yield* control.loseSession(session);
    const ended = yield* eventually(
      awaitEntry(bot.id, "work-fold").pipe(
        Effect.map((fold) =>
          fold.status._tag === "finished" ? Option.some(fold.status) : Option.none(),
        ),
      ),
    );
    assert.deepStrictEqual([ended.ending, ended.finishedAt], ["interrupted", lastSeen]);
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect(
  "shows the bot retrying while the engine tries its AI again, and leaves no trace once it recovers",
  () =>
    Effect.gen(function* () {
      const control = yield* TestEngineControl;
      const states = yield* BotStates;
      const bot = yield* createBot("Ana");
      const session = yield* engineSession(bot.id);
      yield* sendToBot(bot.id, "Translate the docs.");
      const turnId = yield* nextTurn(bot.id);
      const retrying = states
        .of(bot.id)
        .pipe(
          Effect.map((state) =>
            state._tag === "thinking" || state._tag === "working" ? state.retrying : null,
          ),
        );

      yield* control.retry({ sessionId: session, turnId, retrying: true });
      yield* until(Effect.map(retrying, (now) => now === true));
      yield* control.retry({ sessionId: session, turnId, retrying: false });
      yield* until(Effect.map(retrying, (now) => now === false));

      yield* control.finishTurn({ sessionId: session, turnId, outcome: { _tag: "completed" } });
      yield* turnEnded(bot.id);
      assert.deepStrictEqual(yield* noticesOf(bot.id), []);
    }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect(
  "tells the conversation once that the AI asks before acting, however often the engine says it, and not for a mode the bot left",
  () =>
    Effect.gen(function* () {
      const control = yield* TestEngineControl;
      const bot = yield* createBot("Ana", undefined, "full-access");
      const session = yield* engineSession(bot.id);
      yield* sendToBot(bot.id, "Deploy the site.");
      const turnId = yield* nextTurn(bot.id);
      const fullAccess = {
        _tag: "asks-before-acting",
        permissionMode: "full-access",
        details: "Full access is running with approval checks.",
      } as const;
      // Said of a turn that asked for Auto before the operator chose Full access.
      const auto = { _tag: "asks-before-acting", permissionMode: "auto" } as const;

      yield* control.engineNotice({ sessionId: session, turnId, notice: fullAccess });
      yield* control.engineNotice({ sessionId: session, turnId, notice: fullAccess });
      yield* control.engineNotice({ sessionId: session, turnId, notice: auto });
      yield* control.finishTurn({ sessionId: session, turnId, outcome: { _tag: "completed" } });
      yield* turnEnded(bot.id);
      yield* flushed(bot.id);

      const shown = (yield* conversation(bot.id)).flatMap((entry) =>
        entry._tag === "notice" && entry.notice._tag === "asks-before-acting" ? [entry.notice] : [],
      );
      assert.deepStrictEqual(shown, [fullAccess]);
    }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("keeps what the engine said of a failure behind its notice", () =>
  Effect.gen(function* () {
    const control = yield* TestEngineControl;
    const bot = yield* createBot("Ana");
    const session = yield* engineSession(bot.id);
    yield* sendToBot(bot.id, "Translate the docs.");
    const turnId = yield* nextTurn(bot.id);
    yield* control.finishTurn({
      sessionId: session,
      turnId,
      outcome: {
        _tag: "failed",
        failure: "unreachable",
        retryAt: null,
        details: "transport_error: The connection to the provider closed.",
      },
    });
    const notice = yield* awaitEntry(bot.id, "notice");
    assert.deepStrictEqual(notice.notice, {
      _tag: "turn-failed",
      failure: "unreachable",
      details: "transport_error: The connection to the provider closed.",
    });
  }).pipe(Effect.provide(TestDomain.layer)),
);
