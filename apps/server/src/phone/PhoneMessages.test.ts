// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import {
  type AppTarget,
  BotId,
  CommandId,
  EntryId,
  type EntryOrder,
  PHONE_CLOSE_CODES,
  PHONE_FRAME_LENGTH,
  PHONE_REPLY_LENGTH,
} from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { DeviceAuth } from "../auth/DeviceAuth.ts";
import { Bots } from "../bots/Bots.ts";
import { Devices } from "../devices/Devices.ts";
import { Entries } from "../entries/Entries.ts";
import { Rooms } from "../rooms/Rooms.ts";
import { SettingsService } from "../settings/SettingsService.ts";
import * as TestDomain from "../testing/domain.ts";
import { linkPhone } from "../testing/phone.ts";
import { PhoneFaces } from "./PhoneFaces.ts";
import { PhoneMessages } from "./PhoneMessages.ts";
import { PhoneWorker } from "./PhoneWorker.ts";

const createBot = (name: string) =>
  Effect.gen(function* () {
    const bots = yield* Bots;
    return yield* bots.create({ commandId: CommandId.make(`create-${name}`), draft: { name } });
  });

const pairPhone = (name: string) =>
  Effect.gen(function* () {
    const devices = yield* Devices;
    const { code } = yield* devices.startPairing;
    return (yield* devices.pair({ code, name })).deviceId;
  });

/** A phone whose app shows a conversation's messages together. */
const linkMessaging = (deviceId: Parameters<typeof linkPhone>[0]) =>
  linkPhone(deviceId, "en", ["messaging"]);

const conversation = (botId: BotId): AppTarget => ({ _tag: "conversation", botId });

const says = (botId: BotId, text: string, target: AppTarget = conversation(botId)) =>
  Effect.gen(function* () {
    const entries = yield* Entries;
    return yield* entries.append({
      target,
      entry: {
        _tag: "message",
        author: { _tag: "bot", botId },
        text,
        attachments: [],
        mentions: { _tag: "bots", ids: [] },
        delivery: { _tag: "delivered" },
        commandId: null,
      },
    });
  });

const previews = (on: boolean) =>
  Effect.gen(function* () {
    yield* (yield* SettingsService).update({
      commandId: CommandId.make(`previews-${on}`),
      changes: { notifications: { enabled: true, previews: on } },
    });
  });

/** A pass of the worker that began after everything so far: what it sends, it has sent. */
const delivered = Effect.gen(function* () {
  yield* (yield* PhoneWorker).deliverPending;
});

/** How far the bot's conversation is read. */
const readMark = (botId: BotId) =>
  SqlClient.SqlClient.use(
    (sql) => sql<{ readonly through: number | null }>`
      SELECT read_through_order AS through FROM conversations WHERE bot_id = ${botId}
    `,
  ).pipe(Effect.map(([row]) => row?.through ?? null));

/** What the operator wrote in the bot's conversation. */
const written = (botId: BotId) =>
  SqlClient.SqlClient.use(
    (sql) => sql<{ readonly id: string; readonly position: number; readonly text: string }>`
      SELECT id, position, json_extract(body_json, '$.text') AS text FROM entries
      WHERE conversation_bot_id = ${botId} AND author_kind = 'operator'
    `,
  );

const dismissalsOf = (deviceId: string) =>
  SqlClient.SqlClient.use(
    (sql) => sql<{ readonly id: string }>`
      SELECT id FROM phone_dismissals WHERE device_id = ${deviceId}
    `,
  );

const deliveriesOf = (deviceId: string) =>
  SqlClient.SqlClient.use(
    (sql) => sql<{ readonly entry_id: string }>`
      SELECT entry_id FROM phone_deliveries WHERE device_id = ${deviceId}
    `,
  ).pipe(Effect.map((rows) => rows.map((row) => row.entry_id)));

it.effect("tells a phone that shows conversations who wrote what, and an older app as before", () =>
  Effect.gen(function* () {
    const faces = yield* PhoneFaces;
    const scout = yield* createBot("Scout");
    const scribe = yield* createBot("Scribe");
    const phone = yield* pairPhone("Phone");
    const messaging = yield* linkMessaging(phone);
    const older = yield* linkPhone(yield* pairPhone("Old phone"));
    const scoutFace = Option.getOrThrow(yield* faces.botKey(scout.id));

    const entry = yield* says(scout.id, "The build is green");
    const told = yield* messaging.nextNotification;
    assert.deepStrictEqual(
      [told.from, told.message],
      [
        { botId: scout.id, name: "Scout", face: scoutFace },
        { order: entry.order, at: entry.createdAt, text: "The build is green", room: null },
      ],
    );
    const before = yield* older.nextNotification;
    assert.deepStrictEqual([before.from, before.message], [undefined, undefined]);

    // In a room, the room is named, with its own face.
    const room = yield* (yield* Rooms).create({
      commandId: CommandId.make("create-launch"),
      name: "launch",
      members: [scout.id, scribe.id],
    });
    yield* says(scout.id, "Shipping now", { _tag: "room", roomId: room.id });
    const roomFace = Option.getOrThrow(yield* faces.roomKey(room.id));
    const inRoom = yield* messaging.nextNotification;
    assert.deepStrictEqual(inRoom.message?.room, { name: "launch", face: roomFace });

    // Previews turned off while the phone was away, after the words were
    // written: who wrote still goes, what they wrote does not.
    for (const { id } of [told, inRoom]) yield* messaging.say({ type: "received", id });
    yield* messaging.hangUp;
    yield* messaging.ended;
    yield* says(scout.id, "The keys are in the vault");
    yield* previews(false);
    const back = yield* linkMessaging(phone);
    const plain = yield* back.nextNotification;
    assert.deepStrictEqual([plain.from?.name, plain.message?.text], ["Scout", null]);
  }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect("sends a reply once however often the phone says it, and reads what it showed", () =>
  Effect.gen(function* () {
    const scout = yield* createBot("Scout");
    const phone = yield* pairPhone("Phone");
    const link = yield* linkMessaging(phone);
    const asked = yield* says(scout.id, "Ship it?");
    yield* link.nextNotification;
    // Written as the person replies, and not shown on the phone yet.
    const later = yield* says(scout.id, "Or wait for the review?");

    // Longer than any other frame a phone says.
    const text = `Yes. ${"Ship it. ".repeat(PHONE_FRAME_LENGTH / 4)}`;
    const id = CommandId.make("reply-1");
    const reply = {
      type: "reply",
      id,
      target: conversation(scout.id),
      text,
      readThrough: asked.order,
    } as const;
    yield* link.say(reply);
    assert.deepStrictEqual(yield* link.nextOf("replied"), { type: "replied", id });
    // The phone did not hear it, and says it again on its next link.
    yield* link.say(reply);
    assert.deepStrictEqual(yield* link.nextOf("replied"), { type: "replied", id });

    const [sent, ...more] = yield* written(scout.id);
    if (sent === undefined) return assert.fail("The reply was written");
    assert.deepStrictEqual([sent.text, more], [text, []]);
    // Sent from this phone, from its notification: its bot reads which.
    assert.deepStrictEqual(yield* (yield* Entries).sentFrom(EntryId.make(sent.id)), {
      via: "notification",
      device: phone,
    });
    // Read up to what the phone showed: the later message still reaches it, unread.
    assert.strictEqual(yield* readMark(scout.id), asked.order);
    assert.deepStrictEqual(yield* deliveriesOf(phone), [later.id]);

    // A reply that names nothing it showed reads nothing.
    const quiet = CommandId.make("reply-2");
    yield* link.say({ type: "reply", id: quiet, target: conversation(scout.id), text: "Later." });
    assert.deepStrictEqual(yield* link.nextOf("replied"), { type: "replied", id: quiet });
    assert.strictEqual(yield* readMark(scout.id), asked.order);
  }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect("does nothing a phone said once it is revoked", () =>
  Effect.gen(function* () {
    const scout = yield* createBot("Scout");
    const phone = yield* pairPhone("Phone");
    const asked = yield* says(scout.id, "Ship it?");
    yield* (yield* DeviceAuth).revoke(phone);

    // As the queue still held them when the revocation came.
    const messages = yield* PhoneMessages;
    const target = conversation(scout.id);
    yield* messages.handle({
      deviceId: phone,
      frame: { type: "reply", id: CommandId.make("reply-late"), target, text: "Yes." },
    });
    yield* messages.handle({
      deviceId: phone,
      frame: { type: "read", target, through: asked.order },
    });
    assert.deepStrictEqual([yield* written(scout.id), yield* readMark(scout.id)], [[], null]);
  }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect(
  "tells the phone a reply to a bot that is gone is unsent, and ends a reply too long",
  () =>
    Effect.gen(function* () {
      const link = yield* linkMessaging(yield* pairPhone("Phone"));
      const id = CommandId.make("reply-gone");
      yield* link.say({
        type: "reply",
        id,
        target: conversation(BotId.make("bot_gone")),
        text: "Still there?",
      });
      assert.deepStrictEqual(yield* link.nextOf("unsent"), { type: "unsent", id, reason: "gone" });

      yield* link.sayText("x".repeat(PHONE_REPLY_LENGTH + 1));
      assert.strictEqual(yield* link.closed, PHONE_CLOSE_CODES.invalid);
    }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect("takes back what phones show of a conversation read on one, until each takes it", () =>
  Effect.gen(function* () {
    const scout = yield* createBot("Scout");
    const reader = yield* linkMessaging(yield* pairPhone("Phone"));
    const awayPhone = yield* pairPhone("Other phone");
    const away = yield* linkMessaging(awayPhone);
    yield* away.hangUp;
    yield* away.ended;
    const older = yield* linkPhone(yield* pairPhone("Old phone"));

    const entry = yield* says(scout.id, "Done");
    yield* reader.nextNotification;
    yield* older.nextNotification;
    assert.deepStrictEqual(yield* deliveriesOf(awayPhone), [entry.id]);

    yield* reader.say({ type: "read", target: conversation(scout.id), through: entry.order });
    const dismissal = yield* reader.nextOf("dismiss");
    assert.deepStrictEqual(
      [dismissal.target, dismissal.through, yield* readMark(scout.id)],
      [conversation(scout.id), entry.order, entry.order],
    );
    // An app before dismissals is told nothing of it.
    yield* delivered;
    assert.deepStrictEqual(yield* older.pending, []);

    // The phone away gets the read, and not the message read meanwhile.
    assert.deepStrictEqual(yield* deliveriesOf(awayPhone), []);
    const back = yield* linkMessaging(awayPhone);
    yield* delivered;
    const [taken, ...rest] = yield* back.pending;
    if (taken?.type !== "dismiss") return assert.fail("The phone away hears of the read");
    assert.deepStrictEqual([taken.through, rest], [entry.order, []]);
    yield* back.say({ type: "received", id: taken.id });
    yield* back.settled;
    assert.deepStrictEqual(yield* dismissalsOf(awayPhone), []);
  }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect(
  "drops a read its phone did not take within a day",
  () =>
    Effect.gen(function* () {
      const scout = yield* createBot("Scout");
      const phone = yield* pairPhone("Phone");
      const away = yield* linkMessaging(phone);
      yield* away.hangUp;
      yield* away.ended;
      const entry = yield* says(scout.id, "Done");
      const read = (through: EntryOrder) =>
        Effect.gen(function* () {
          yield* (yield* Entries).markRead(conversation(scout.id), through);
        });
      // Read on the laptop.
      yield* read(entry.order);
      assert.strictEqual((yield* dismissalsOf(phone)).length, 1);

      yield* TestClock.adjust("1 day");
      const back = yield* linkMessaging(phone);
      yield* delivered;
      assert.deepStrictEqual(yield* back.pending, []);
      assert.deepStrictEqual(yield* dismissalsOf(phone), []);
    }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
  // A day of the test clock runs each minute's check of the bots' states.
  { timeout: 60_000 },
);
