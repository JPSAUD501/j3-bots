// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import type { TelemetryEvent } from "@j3-bots/contracts";
import { TestEngineControl } from "@j3-bots/engine-t3/testing";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";
import { SettingsService } from "../settings/SettingsService.ts";
import * as TestDomain from "../testing/domain.ts";
import { recorded } from "../testing/telemetry.ts";
import {
  command,
  createBot,
  createNewBot,
  engineSession,
  eventually,
  finishRunning,
  nextTurn,
  saysDone,
  sendToBot,
  turnEnded,
  turnFinishes,
} from "../testing/turns.ts";
import { TelemetrySwitch } from "./TelemetrySwitch.ts";

type Named<Name extends TelemetryEvent["event"]> = Extract<
  TelemetryEvent,
  { readonly event: Name }
>;

/** The properties of each event named `name` the domain recorded, in order. */
const propertiesOf = <Name extends TelemetryEvent["event"]>(name: Name) =>
  recorded.pipe(
    Effect.map((all) =>
      all
        .map((each) => each.event)
        .filter((event): event is Named<Name> => event.event === name)
        .map((event) => event.properties),
    ),
  );

/** What the first `count` turns that ended told, once all are recorded: after the commit that ends each. */
const turnsFinished = (count: number) =>
  eventually(
    recorded.pipe(
      Effect.map((all) => {
        const turns = all.flatMap(({ event }) =>
          event.event === "turn.finished" ? [event.properties] : [],
        );
        return turns.length >= count ? Option.some(turns) : Option.none();
      }),
    ),
  );

it.effect(
  "records a bot made, the operator's message and the turn it woke, once each is kept",
  () =>
    Effect.gen(function* () {
      const bot = yield* createBot("Ana");
      assert.deepStrictEqual(yield* propertiesOf("bot.created"), [
        { harness: "claude-code", fromTemplate: false, by: "operator" },
      ]);

      yield* sendToBot(bot.id, "Hi");
      assert.deepStrictEqual(yield* propertiesOf("message.sent"), [
        { place: "conversation", mention: false, reply: false, quote: false, attachments: false },
      ]);

      yield* finishRunning(bot.id);
      const finished = yield* turnsFinished(2);
      // The bot's first turn, which no one asked for, then the one the message woke.
      assert.deepStrictEqual(
        finished.map((each) => [each.origin, each.outcome, each.failure]),
        [
          ["other", "completed", null],
          ["conversation", "completed", null],
        ],
      );
    }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("turns usage data off at once when the operator turns the switch off", () =>
  Effect.gen(function* () {
    const settings = yield* SettingsService;
    const onOff = yield* TelemetrySwitch;
    assert.deepStrictEqual((yield* settings.get).telemetry, {
      enabled: true,
      heldOff: false,
      diagnostics: true,
    });

    const saved = yield* settings.update({ commandId: command(), changes: { telemetry: false } });
    assert.strictEqual(saved.telemetry?.enabled, false);
    assert.isFalse(yield* onOff.enabled);
  }).pipe(Effect.provide(TestDomain.layer)),
);

/** Where the wait of the bot's turn `count` went: the queue, the engine's start, the first word, all of it. */
const waitsOfTurn = (count: number) =>
  turnsFinished(count).pipe(
    Effect.map((all) => {
      const turn = all[count - 1];
      return [turn?.queueMs, turn?.startMs, turn?.firstWordMs, turn?.wakeToWordMs];
    }),
  );

it.effect("tells where the wait for a bot's first word went", () =>
  Effect.gen(function* () {
    const bot = yield* createBot("Ana");

    // The engine starts the turn at once, and the bot speaks 2.34 s into it.
    yield* sendToBot(bot.id, "Hi");
    const first = yield* nextTurn(bot.id);
    yield* TestClock.adjust("2340 millis");
    yield* saysDone(bot.id);
    // It said it is done, and its turn still runs: the next message waits for its end.
    yield* sendToBot(bot.id, "And then?");
    yield* TestClock.adjust("1 second");
    yield* turnFinishes(bot.id);
    yield* nextTurn(bot.id, first);
    assert.deepStrictEqual<unknown>(yield* waitsOfTurn(2), [0, 0, 2_300, 2_300]);

    yield* TestClock.adjust("700 millis");
    yield* finishRunning(bot.id, first);
    assert.deepStrictEqual<unknown>(yield* waitsOfTurn(3), [null, null, 700, null]);
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("tells no wait for a turn that began just after the message as J3 Bots' own", () =>
  Effect.gen(function* () {
    // The message comes before the new bot's opening turn is seen to start, and waits for all of it.
    const bot = yield* createNewBot("Ana");
    yield* sendToBot(bot.id, "Hi");
    const opening = yield* nextTurn(bot.id);
    yield* TestClock.adjust("3 minutes");
    yield* turnFinishes(bot.id);
    yield* finishRunning(bot.id, opening);
    assert.deepStrictEqual<unknown>(yield* waitsOfTurn(2), [null, 0, 0, null]);
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("tells no usage limit's length as the wait of the turn that goes on after it", () =>
  Effect.gen(function* () {
    const control = yield* TestEngineControl;
    const bot = yield* createBot("Ana");
    const sessionId = yield* engineSession(bot.id);
    yield* sendToBot(bot.id, "Translate the docs.");
    const turnId = yield* nextTurn(bot.id);
    const resumesAt = DateTime.add(yield* DateTime.now, { hours: 3 });
    yield* control.finishTurn({
      sessionId,
      turnId,
      outcome: { _tag: "failed", failure: "usage-limit", retryAt: resumesAt },
      continuation: { resumesAt },
    });
    yield* turnEnded(bot.id);
    assert.deepStrictEqual<unknown>(yield* waitsOfTurn(2), [0, 0, null, null]);

    yield* TestClock.adjust("3 hours");
    yield* control.resumeContinuation({ sessionId, turnId });
    yield* finishRunning(bot.id, turnId);
    assert.deepStrictEqual<unknown>(yield* waitsOfTurn(3), [null, null, 0, null]);
  }).pipe(Effect.provide(TestDomain.layer)),
);
