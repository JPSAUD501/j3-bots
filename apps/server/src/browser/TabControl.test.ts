// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import { BotId, DeviceId } from "@j3-bots/contracts";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { BOT_LEASE, makeTabControl, PERSON_HOLD, QUEUE_WAIT } from "./TabControl.ts";

const ana = BotId.make("bot-ana");
const leo = BotId.make("bot-leo");
const phone = DeviceId.make("device-phone");
const laptop = DeviceId.make("device-laptop");

it.effect("runs one bot's action at a time, and lets another bot's wait for the lease", () =>
  Effect.gen(function* () {
    const control = yield* makeTabControl;
    const order: Array<string> = [];
    const gate = yield* Deferred.make<void>();
    const first = yield* control
      .act(ana, Deferred.await(gate).pipe(Effect.andThen(Effect.sync(() => order.push("ana")))))
      .pipe(Effect.forkChild);
    yield* Effect.yieldNow;
    const second = yield* control
      .act(
        leo,
        Effect.sync(() => order.push("leo")),
      )
      .pipe(Effect.forkChild);
    yield* Effect.yieldNow;
    assert.deepStrictEqual(order, []);
    yield* Deferred.succeed(gate, undefined);
    yield* Fiber.join(first);
    // Ana keeps the lease a while after her action: Leo's runs once it lapses.
    yield* TestClock.adjust(BOT_LEASE);
    yield* Fiber.join(second);
    assert.deepStrictEqual(order, ["ana", "leo"]);
  }).pipe(Effect.scoped),
);

it.effect("lets the bot that holds the lease go on while another bot waits for the tab", () =>
  Effect.gen(function* () {
    const control = yield* makeTabControl;
    const order: Array<string> = [];
    yield* control.act(
      ana,
      Effect.sync(() => order.push("ana")),
    );
    const waiting = yield* control
      .act(
        leo,
        Effect.sync(() => order.push("leo")),
      )
      .pipe(Effect.forkChild);
    yield* Effect.yieldNow;
    yield* control.act(
      ana,
      Effect.sync(() => order.push("ana again")),
    );
    yield* TestClock.adjust(BOT_LEASE);
    yield* Fiber.join(waiting);
    assert.deepStrictEqual(order, ["ana", "ana again", "leo"]);
  }).pipe(Effect.scoped),
);

it.effect(
  "fails a bot's action that waited for all of the queue's wait, naming the bot that held the tab",
  () =>
    Effect.gen(function* () {
      const control = yield* makeTabControl;
      const holding = yield* control.act(ana, Effect.never).pipe(Effect.forkChild);
      yield* Effect.yieldNow;
      const waiting = yield* control.act(leo, Effect.void).pipe(Effect.flip, Effect.forkChild);
      yield* TestClock.adjust(QUEUE_WAIT);
      const refused = yield* Fiber.join(waiting);
      assert.strictEqual(refused.reason, "bot");
      assert.strictEqual(refused.botId, ana);
      yield* Fiber.interrupt(holding);
    }).pipe(Effect.scoped),
);

it.effect(
  "gives the tab to a person at once, and has a bot's action wait for their input to stop, then not run",
  () =>
    Effect.gen(function* () {
      const control = yield* makeTabControl;
      let ran = false;
      assert.isTrue(yield* control.personInput(phone));
      const waiting = yield* control
        .act(
          ana,
          Effect.sync(() => {
            ran = true;
          }),
        )
        .pipe(Effect.flip, Effect.forkChild);
      yield* Effect.yieldNow;
      assert.isUndefined(waiting.pollUnsafe());
      yield* TestClock.adjust(PERSON_HOLD);
      assert.strictEqual((yield* Fiber.join(waiting)).reason, "stopped");
      assert.isFalse(ran);
      // The next one is planned on the page they left.
      yield* control.act(ana, Effect.void);
    }).pipe(Effect.scoped),
);

it.effect("fails a bot's action when the person goes on using the tab for all of its wait", () =>
  Effect.gen(function* () {
    const control = yield* makeTabControl;
    yield* control.personInput(phone);
    const waiting = yield* control.act(ana, Effect.void).pipe(Effect.flip, Effect.forkChild);
    yield* Effect.yieldNow;
    const quarter = Duration.millis(Duration.toMillis(QUEUE_WAIT) / 4);
    for (let passed = 0; passed < 4; passed++) {
      assert.isUndefined(waiting.pollUnsafe());
      yield* control.personInput(phone);
      yield* TestClock.adjust(quarter);
    }
    // The hold their last input began may be the end of it: only going on fails the action.
    assert.isUndefined(waiting.pollUnsafe());
    yield* control.personInput(phone);
    assert.strictEqual((yield* Fiber.join(waiting)).reason, "person");
  }).pipe(Effect.scoped),
);

it.effect("waits a person's hold out past its own wait when they have stopped by then", () =>
  Effect.gen(function* () {
    const control = yield* makeTabControl;
    yield* control.personInput(phone);
    const waiting = yield* control.act(ana, Effect.void).pipe(Effect.flip, Effect.forkChild);
    yield* Effect.yieldNow;
    const second = Duration.seconds(1);
    for (let passed = 0; passed < Duration.toSeconds(QUEUE_WAIT) - 1; passed++) {
      yield* TestClock.adjust(second);
      yield* control.personInput(phone);
    }
    yield* TestClock.adjust(second);
    assert.isUndefined(waiting.pollUnsafe());
    yield* TestClock.adjust(PERSON_HOLD);
    assert.strictEqual((yield* Fiber.join(waiting)).reason, "stopped");
  }).pipe(Effect.scoped),
);

it.effect("keeps a person's wait for me until they give the tab back", () =>
  Effect.gen(function* () {
    const control = yield* makeTabControl;
    assert.isTrue(yield* control.waitForMe(phone));
    // Their input keeps the open hold.
    assert.isTrue(yield* control.personInput(phone));
    yield* TestClock.adjust(Duration.minutes(10));
    const refused = yield* control.act(ana, Effect.void).pipe(Effect.flip);
    assert.strictEqual(refused.reason, "waiting");
    yield* control.release(phone, false);
    yield* control.act(ana, Effect.void);
  }).pipe(Effect.scoped),
);

it.effect("hands back an idle release only once the person's hold lapses", () =>
  Effect.gen(function* () {
    const control = yield* makeTabControl;
    yield* control.waitForMe(phone);
    yield* control.release(phone, true);
    const holder = (yield* control.state).holder;
    assert.isTrue(holder?.kind === "person" && holder.until !== null);
    yield* TestClock.adjust(PERSON_HOLD);
    assert.isNull((yield* control.state).holder);
  }).pipe(Effect.scoped),
);

it.effect(
  "leaves a person's use of the page to one device, and their wait for me to all of them",
  () =>
    Effect.gen(function* () {
      const control = yield* makeTabControl;
      yield* control.personInput(phone);
      const { epoch } = yield* control.state;
      assert.isFalse(yield* control.personInput(laptop));
      assert.isFalse(yield* control.waitForMe(laptop));
      // Another device's release gives nothing back, nor does its Continue.
      yield* control.release(laptop, false);
      yield* control.goOn(laptop);
      const state = yield* control.state;
      assert.isTrue(state.holder?.kind === "person" && state.holder.device === phone);
      assert.strictEqual(state.epoch, epoch);

      yield* control.waitForMe(phone);
      const asked = (yield* control.state).holder;
      assert.isTrue(yield* control.personInput(laptop));
      yield* TestClock.adjust(PERSON_HOLD);
      assert.deepStrictEqual((yield* control.state).holder, asked);
      assert.strictEqual((yield* control.state).usedFrom, laptop);
      yield* control.goOn(laptop);
      assert.isNull((yield* control.state).holder);
    }).pipe(Effect.scoped),
);

it.effect("holds the tab while a keyboard is up on it, which asks nothing of the bots", () =>
  Effect.gen(function* () {
    const control = yield* makeTabControl;
    assert.isTrue(yield* control.typing(phone, true));
    const waiting = yield* control.act(ana, Effect.void).pipe(Effect.flip, Effect.forkChild);
    yield* TestClock.adjust(QUEUE_WAIT);
    assert.strictEqual((yield* Fiber.join(waiting)).reason, "person");
    const { holder } = yield* control.state;
    assert.isTrue(holder?.kind === "person" && holder.until === null && holder.anywhere !== true);
    yield* control.typing(phone, false);
    yield* TestClock.adjust(PERSON_HOLD);
    assert.isNull((yield* control.state).holder);

    // Put away during their wait for me, it leaves that as it is.
    yield* control.waitForMe(phone);
    yield* control.typing(phone, true);
    yield* control.typing(phone, false);
    yield* TestClock.adjust(PERSON_HOLD);
    assert.isTrue((yield* control.state).holder?.kind === "person");
  }).pipe(Effect.scoped),
);

it.effect(
  "never runs a queued action a person came before, however soon they gave the tab back",
  () =>
    Effect.gen(function* () {
      const control = yield* makeTabControl;
      const gate = yield* Deferred.make<void>();
      const holding = yield* control.act(ana, Deferred.await(gate)).pipe(Effect.forkChild);
      yield* Effect.yieldNow;
      const waiting = yield* control.act(leo, Effect.void).pipe(Effect.flip, Effect.forkChild);
      yield* Effect.yieldNow;
      yield* control.personInput(phone);
      yield* control.release(phone, false);
      yield* Deferred.succeed(gate, undefined);
      assert.strictEqual((yield* Fiber.join(waiting)).reason, "stopped");
      yield* Fiber.join(holding);
    }).pipe(Effect.scoped),
);

it.effect("fails a bot's waiting action at once when the person asks the bots to wait", () =>
  Effect.gen(function* () {
    const control = yield* makeTabControl;
    yield* control.personInput(phone);
    const waiting = yield* control.act(ana, Effect.void).pipe(Effect.flip, Effect.forkChild);
    yield* Effect.yieldNow;
    yield* control.waitForMe(phone);
    assert.strictEqual((yield* Fiber.join(waiting)).reason, "waiting");
  }).pipe(Effect.scoped),
);

it.effect(
  "lets the server's fill go before a queued bot, and tells it when a person took the tab",
  () =>
    Effect.gen(function* () {
      const control = yield* makeTabControl;
      const gate = yield* Deferred.make<void>();
      const order: Array<string> = [];
      const running = yield* control.act(ana, Deferred.await(gate)).pipe(Effect.forkChild);
      yield* Effect.yieldNow;
      const queued = yield* control
        .act(
          leo,
          Effect.sync(() => order.push("leo")),
        )
        .pipe(Effect.forkChild);
      yield* Effect.yieldNow;
      const filling = yield* control
        .fill((stillHeld) =>
          Effect.gen(function* () {
            order.push("fill");
            yield* control.personInput(phone);
            return yield* Effect.exit(stillHeld);
          }),
        )
        .pipe(Effect.forkChild);
      yield* Effect.yieldNow;
      yield* Deferred.succeed(gate, undefined);
      yield* Fiber.join(running);
      const stillHeld = yield* Fiber.join(filling);
      assert.isTrue(Exit.isFailure(stillHeld));
      yield* Fiber.interrupt(queued);
      assert.deepStrictEqual(order, ["fill"]);
    }).pipe(Effect.scoped),
);

it.effect("fails a withdrawn bot's queued action and every action once the tab closes", () =>
  Effect.gen(function* () {
    const control = yield* makeTabControl;
    const holding = yield* control.act(ana, Effect.never).pipe(Effect.forkChild);
    yield* Effect.yieldNow;
    const waiting = yield* control.act(leo, Effect.void).pipe(Effect.flip, Effect.forkChild);
    yield* Effect.yieldNow;
    yield* control.withdraw(leo);
    assert.strictEqual((yield* Fiber.join(waiting)).reason, "withdrawn");
    yield* Fiber.interrupt(holding);
    yield* control.close;
    assert.strictEqual((yield* control.act(ana, Effect.void).pipe(Effect.flip)).reason, "closed");
  }).pipe(Effect.scoped),
);

it.effect(
  "lets a person take the tab during a fill, and their input wait until its typing ends",
  () =>
    Effect.gen(function* () {
      const control = yield* makeTabControl;
      const typing = yield* Deferred.make<void>();
      const filling = yield* control.fill(() => Deferred.await(typing)).pipe(Effect.forkChild);
      yield* Effect.yieldNow;
      assert.isTrue(yield* control.personInput(phone));
      const input = yield* control.afterFill.pipe(Effect.forkChild);
      yield* Effect.yieldNow;
      assert.isUndefined(input.pollUnsafe());
      yield* Deferred.succeed(typing, undefined);
      yield* Fiber.join(filling);
      yield* Fiber.join(input);
      // With no fill, input goes at once.
      yield* control.afterFill;
    }).pipe(Effect.scoped),
);

it.effect("leaves no lease to a bot withdrawn while its action ran", () =>
  Effect.gen(function* () {
    const control = yield* makeTabControl;
    const gate = yield* Deferred.make<void>();
    const running = yield* control.act(ana, Deferred.await(gate)).pipe(Effect.forkChild);
    yield* Effect.yieldNow;
    yield* control.withdraw(ana);
    yield* Deferred.succeed(gate, undefined);
    yield* Fiber.join(running);
    assert.isNull((yield* control.state).holder);
    // Another bot acts at once, with no lease to wait out.
    yield* control.act(leo, Effect.void);
  }).pipe(Effect.scoped),
);
