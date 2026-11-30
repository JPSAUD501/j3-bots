// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import type { DeviceId, PhoneOutcome, PhoneServerFrame } from "@j3-bots/contracts";
import type { SessionId } from "@j3-bots/engine-t3";
import { PHONE_NOTES } from "@j3-bots/prompts";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";
import { Devices } from "../devices/Devices.ts";
import * as TestDomain from "../testing/domain.ts";
import { linkPhone } from "../testing/phone.ts";
import { createBot, engineSession } from "../testing/turns.ts";
import { BotTools } from "../tools/BotTools.ts";
import { ToolLists } from "../tools/ToolLists.ts";
import { PhoneAbilities } from "./PhoneAbilities.ts";

let calls = 0;

const pairPhone = (name: string) =>
  Effect.gen(function* () {
    const devices = yield* Devices;
    const { code } = yield* devices.startPairing;
    return (yield* devices.pair({ code, name })).deviceId;
  });

const listsTool = (session: SessionId, tool: string) =>
  Effect.gen(function* () {
    const list = yield* (yield* ToolLists).list(session);
    return list.tools.some(({ name }) => name === tool);
  });

const useTool = (session: SessionId, tool: string, args: { readonly [key: string]: string } = {}) =>
  Effect.gen(function* () {
    return yield* (yield* BotTools).call({
      requestId: `phone-${++calls}`,
      sessionId: session,
      tool,
      arguments: args,
    });
  });

/** The next call the server sent on a link, passing over any other frame. */
const nextCall = (next: Effect.Effect<PhoneServerFrame>) =>
  Effect.gen(function* () {
    while (true) {
      const frame = yield* next;
      if (frame.type === "call") return frame;
    }
  });

const HERE = {
  latitude: -23.5,
  longitude: -46.6,
  accuracyMeters: 12,
  at: "2026-03-14T09:30:00-03:00",
};

const located = (deviceId: DeviceId) =>
  Effect.gen(function* () {
    const ana = yield* createBot("Ana");
    yield* (yield* PhoneAbilities).set(deviceId, "location", [ana.id]);
    return { ana, session: yield* engineSession(ana.id) };
  });

it.effect(
  "lists a phone's tool only to a bot the phone lets use it, and answers what the phone did",
  () =>
    Effect.gen(function* () {
      const phone = yield* pairPhone("Pixel");
      const link = yield* linkPhone(phone);
      const { session } = yield* located(phone);
      const bia = yield* engineSession((yield* createBot("Bia")).id);
      assert.isTrue(yield* listsTool(session, "phone_location"));
      assert.isFalse(yield* listsTool(session, "phone_calendar_events"));
      assert.isFalse(yield* listsTool(bia, "phone_location"));

      const asked = yield* useTool(session, "phone_location").pipe(
        Effect.forkScoped({ startImmediately: true }),
      );
      const call = yield* nextCall(link.next);
      assert.deepStrictEqual(call.request, { action: "location.current" });
      yield* link.say({ type: "answer", id: call.id, outcome: { _tag: "done", value: HERE } });
      assert.deepStrictEqual(yield* Fiber.join(asked), { _tag: "result", value: HERE });

      // A bridge that still lists it gets a refusal from the server.
      assert.deepStrictEqual(yield* useTool(bia, "phone_location"), {
        _tag: "refused",
        message: PHONE_NOTES.notAllowed,
      });
    }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect("says why the phone did not do it, in the bot's words", () =>
  Effect.gen(function* () {
    const phone = yield* pairPhone("Pixel");
    const link = yield* linkPhone(phone);
    const { session } = yield* located(phone);
    const answers: ReadonlyArray<readonly [PhoneOutcome, string]> = [
      [{ _tag: "failed", reason: "permission" }, PHONE_NOTES.failed.permission],
      [
        { _tag: "failed", reason: "unavailable", detail: "Location is off." },
        `${PHONE_NOTES.failed.unavailable} Location is off.`,
      ],
      // An answer the action's result does not read.
      [
        { _tag: "done", value: { latitude: "south" } },
        "The phone answered in a way this J3 Bots does not read: the app on it may need an update.",
      ],
    ];
    for (const [outcome, message] of answers) {
      const asked = yield* useTool(session, "phone_location").pipe(
        Effect.forkScoped({ startImmediately: true }),
      );
      const call = yield* nextCall(link.next);
      yield* link.say({ type: "answer", id: call.id, outcome });
      assert.deepStrictEqual(yield* Fiber.join(asked), { _tag: "refused", message });
    }
  }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect("answers at once that a phone is out of reach, and since when", () =>
  Effect.gen(function* () {
    const phone = yield* pairPhone("Pixel");
    const link = yield* linkPhone(phone);
    const heard = yield* DateTime.now;
    const { session } = yield* located(phone);
    yield* link.hangUp;
    yield* link.ended;
    yield* TestClock.adjust(Duration.hours(1));

    assert.deepStrictEqual(yield* useTool(session, "phone_location"), {
      _tag: "refused",
      message: PHONE_NOTES.outOfReach("Pixel", DateTime.formatIso(heard)),
    });
  }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect(
  "tells the bot it may or may not be done when the link drops or the phone does not answer in time",
  () =>
    Effect.gen(function* () {
      const phone = yield* pairPhone("Pixel");
      const first = yield* linkPhone(phone);
      const { session } = yield* located(phone);
      const unanswered = { _tag: "refused", message: PHONE_NOTES.unanswered } as const;

      const dropped = yield* useTool(session, "phone_location").pipe(
        Effect.forkScoped({ startImmediately: true }),
      );
      yield* nextCall(first.next);
      yield* first.hangUp;
      assert.deepStrictEqual(yield* Fiber.join(dropped), unanswered);

      const second = yield* linkPhone(phone);
      const slow = yield* useTool(session, "phone_location").pipe(
        Effect.forkScoped({ startImmediately: true }),
      );
      const call = yield* nextCall(second.next);
      yield* TestClock.adjust(Duration.seconds(20));
      assert.deepStrictEqual(yield* Fiber.join(slow), unanswered);
      // Too late: the answer reaches no call.
      yield* second.say({ type: "answer", id: call.id, outcome: { _tag: "done", value: HERE } });
      yield* second.settled;
    }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect(
  "has a bot name the phone when two let it use the same thing, and reaches the one it names",
  () =>
    Effect.gen(function* () {
      const pixel = yield* pairPhone("Pixel");
      const galaxy = yield* pairPhone("Galaxy");
      yield* linkPhone(pixel);
      const galaxyLink = yield* linkPhone(galaxy);
      const { ana, session } = yield* located(pixel);
      yield* (yield* PhoneAbilities).set(galaxy, "location", [ana.id]);

      assert.deepStrictEqual(yield* useTool(session, "phone_location"), {
        _tag: "refused",
        message: PHONE_NOTES.which(["Pixel", "Galaxy"]),
      });
      const asked = yield* useTool(session, "phone_location", { phone: "galaxy" }).pipe(
        Effect.forkScoped({ startImmediately: true }),
      );
      const call = yield* nextCall(galaxyLink.next);
      yield* galaxyLink.say({
        type: "answer",
        id: call.id,
        outcome: { _tag: "done", value: HERE },
      });
      assert.deepStrictEqual(yield* Fiber.join(asked), { _tag: "result", value: HERE });
    }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect(
  "takes a phone's abilities away with its link, and lists the bot's tools again without them",
  () =>
    Effect.gen(function* () {
      const abilities = yield* PhoneAbilities;
      const lists = yield* ToolLists;
      const phone = yield* pairPhone("Pixel");
      const link = yield* linkPhone(phone);
      const { ana, session } = yield* located(phone);
      const before = yield* lists.list(session);

      yield* link.say({ type: "bye" });
      yield* link.ended;
      const changed = yield* lists.changes({ sessionId: session, since: before.version });
      assert.isTrue(Option.exists(changed, ({ version }) => version !== before.version));
      assert.isFalse(yield* listsTool(session, "phone_location"));
      assert.deepStrictEqual(yield* abilities.phonesFor(ana.id, "location"), []);
      assert.deepStrictEqual(yield* abilities.of(phone), []);
      // Turned on again, its link is on again first.
      const refused = yield* abilities.set(phone, "location", [ana.id]).pipe(Effect.flip);
      assert.strictEqual(refused.reason, "phone-link-off");
    }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);
