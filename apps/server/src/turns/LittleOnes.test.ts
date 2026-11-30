// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import {
  type LittleOne,
  LittleOneId,
  NotFound,
  type WorkStep,
  WorkStepId,
} from "@j3-bots/contracts";
import { type EngineLittleOneHistory, LittleOneSource } from "@j3-bots/engine-t3";
import { TestEngineControl } from "@j3-bots/engine-t3/testing";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import * as TestDomain from "../testing/domain.ts";
import {
  awaitEntry,
  createBot,
  engineSession,
  nextTurn,
  sendToBot,
  until,
} from "../testing/turns.ts";
import { LittleOnes } from "./LittleOnes.ts";

const scout = LittleOneId.make("e-scout");
const child = LittleOneSource.make("thread-scout");
const grandchild = LittleOneSource.make("thread-invoices");

const step = (id: string, label: string, at: DateTime.Utc): WorkStep => ({
  id: WorkStepId.make(id),
  kind: "command",
  tool: null,
  label,
  status: "completed",
  startedAt: at,
  finishedAt: at,
});

const history = (
  steps: ReadonlyArray<WorkStep>,
  found: string | null,
  ones: EngineLittleOneHistory["ones"] = [],
): EngineLittleOneHistory => ({
  task: "Find the bakery's open orders.",
  steps,
  earlier: 0,
  found,
  ones,
});

/** The scout as the engine tells it, working or ended at `ended`. */
const told = (at: DateTime.Utc, ended: DateTime.Utc | null) => ({
  id: scout,
  label: "Find the open orders",
  status: ended === null ? ("working" as const) : ("done" as const),
  startedAt: at,
  finishedAt: ended,
  source: child,
});

/** The scout as the bot's latest work fold shows it. */
const shown = (botId: Parameters<typeof awaitEntry>[0]) =>
  awaitEntry(botId, "work-fold").pipe(
    Effect.map((fold): LittleOne | undefined => fold.work?.littleOnes.ones[0]),
  );

/** A bot whose turn has handed the scout work, with what tells the engine about it. */
const scoutTurn = Effect.gen(function* () {
  const control = yield* TestEngineControl;
  const bot = yield* createBot("Ana");
  const sessionId = yield* engineSession(bot.id);
  yield* sendToBot(bot.id, "Check the bakery's orders.");
  const turnId = yield* nextTurn(bot.id);
  const at = yield* DateTime.now;
  const tell = (ended: DateTime.Utc | null) =>
    control.turnWork({
      sessionId,
      turnId,
      work: { plan: null, littleOnes: [told(at, ended)] },
    });
  return { control, bot, at, tell };
});

it.effect("opens a working little one from the engine, then as saved once it ended", () =>
  Effect.gen(function* () {
    const littleOnes = yield* LittleOnes;
    const { control, bot, at, tell } = yield* scoutTurn;
    yield* control.littleOneHistory(child, history([step("ls", "ls orders", at)], null));
    yield* tell(null);
    yield* until(shown(bot.id).pipe(Effect.map((one) => one?.opens === true)));

    // While it works, what the engine tells of it, as it changes.
    const first = yield* Deferred.make<void>();
    const live = yield* littleOnes.follow(scout).pipe(
      Stream.tap(() => Deferred.succeed(first, undefined)),
      Stream.take(2),
      Stream.runCollect,
      Effect.forkChild,
    );
    yield* Deferred.await(first);
    const invoices = {
      id: LittleOneId.make("e-invoices"),
      label: "Read the invoices",
      status: "done" as const,
      startedAt: at,
      finishedAt: at,
      source: grandchild,
    };
    yield* control.littleOneHistory(grandchild, history([], "Two are unpaid."));
    const done = history(
      [step("ls", "ls orders", at), step("grep", "grep open orders", at)],
      "Three orders are open.",
      [invoices],
    );
    yield* control.littleOneHistory(child, done);
    const frames = yield* Fiber.join(live);
    assert.deepStrictEqual(
      frames.map((frame) => frame.steps.length),
      [1, 2],
    );
    assert.strictEqual(frames[0]?.task, "Find the bakery's open orders.");

    // Once it ended, its history as the server saved it then, which still opens
    // when the engine no longer has it, with the little one it handed work to.
    yield* tell(yield* DateTime.now);
    yield* until(
      shown(bot.id).pipe(Effect.map((one) => one?.status === "done" && one.opens === true)),
    );
    yield* control.littleOneHistory(child, null);
    const saved = yield* Stream.runCollect(littleOnes.follow(scout));
    assert.strictEqual(saved.length, 1);
    assert.strictEqual(saved[0]?.found, "Three orders are open.");
    assert.deepStrictEqual(
      saved[0]?.ones.map((one) => [one.label, one.opens]),
      [["Read the invoices", true]],
    );
    const nested = yield* Stream.runCollect(littleOnes.follow(invoices.id));
    assert.strictEqual(nested[0]?.found, "Two are unpaid.");
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("does not open a little one whose history could not be read as it ended", () =>
  Effect.gen(function* () {
    const littleOnes = yield* LittleOnes;
    const { bot, tell } = yield* scoutTurn;
    // The engine keeps a history it cannot give.
    yield* tell(null);
    yield* until(shown(bot.id).pipe(Effect.map((one) => one?.opens === true)));

    yield* tell(yield* DateTime.now);
    yield* until(
      shown(bot.id).pipe(Effect.map((one) => one?.status === "done" && one.opens === undefined)),
    );
    const read = yield* Effect.exit(Stream.runCollect(littleOnes.follow(scout)));
    assert.deepStrictEqual(read, Exit.fail(new NotFound({ resource: "little-one" })));
  }).pipe(Effect.provide(TestDomain.layer)),
);
