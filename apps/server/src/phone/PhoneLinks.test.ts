// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import {
  type BotId,
  CommandId,
  PHONE_ANSWER_LENGTH,
  PHONE_CLOSE_CODES,
  PHONE_FRAME_LENGTH,
  PHONE_LINK_PROTOCOL_VERSION,
  PHONE_SILENCE_SECONDS,
} from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { DeviceAuth } from "../auth/DeviceAuth.ts";
import { Bots } from "../bots/Bots.ts";
import { Devices } from "../devices/Devices.ts";
import { Entries } from "../entries/Entries.ts";
import { SettingsService } from "../settings/SettingsService.ts";
import * as TestDomain from "../testing/domain.ts";
import { linkPhone, openLink } from "../testing/phone.ts";
import { PhoneLinks } from "./PhoneLinks.ts";
import { PhoneWorker } from "./PhoneWorker.ts";

const createBot = (name: string) =>
  Effect.gen(function* () {
    const bots = yield* Bots;
    return yield* bots.create({ commandId: CommandId.make(`create-${name}`), draft: { name } });
  });

const pairPhone = Effect.gen(function* () {
  const devices = yield* Devices;
  const { code } = yield* devices.startPairing;
  return (yield* devices.pair({ code, name: "Phone" })).deviceId;
});

const says = (botId: BotId, text: string) =>
  Effect.gen(function* () {
    const entries = yield* Entries;
    return yield* entries.append({
      target: { _tag: "conversation", botId },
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

const notifications = (enabled: boolean, previews: boolean) =>
  Effect.gen(function* () {
    yield* (yield* SettingsService).update({
      commandId: CommandId.make(`notifications-${enabled}-${previews}`),
      changes: { notifications: { enabled, previews } },
    });
  });

/** A pass of the worker that began after everything so far: what it sends, it has sent. */
const delivered = Effect.gen(function* () {
  yield* (yield* PhoneWorker).deliverPending;
});

const waiting = SqlClient.SqlClient.use(
  (sql) => sql<{ readonly entry_id: string }>`SELECT entry_id FROM phone_deliveries`,
).pipe(Effect.map((rows) => rows.map((row) => row.entry_id)));

it.effect("sends a notification on each link that opens until the phone says it received it", () =>
  Effect.gen(function* () {
    yield* notifications(true, true);
    const scout = yield* createBot("Scout");
    const phone = yield* pairPhone;
    const first = yield* linkPhone(phone);
    const entry = yield* says(scout.id, "The build is green");

    const sent = yield* first.nextNotification;
    assert.deepStrictEqual(
      [sent.kind, sent.title, sent.body, sent.data],
      [
        "message",
        "Scout",
        "The build is green",
        { deviceId: phone, target: { _tag: "conversation", botId: scout.id }, entryId: entry.id },
      ],
    );

    // The phone went before it said so: the next link sends it again, once.
    yield* first.hangUp;
    yield* first.ended;
    const second = yield* linkPhone(phone);
    assert.strictEqual((yield* second.nextNotification).id, sent.id);
    yield* delivered;
    assert.deepStrictEqual(yield* second.pending, []);

    yield* second.say({ type: "received", id: sent.id });
    yield* second.settled;
    assert.deepStrictEqual(yield* waiting, []);
  }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

/** A delivery as its table holds it. */
type DeliveryRow = {
  readonly id: string;
  readonly entry_id: string;
  readonly device_id: string;
  readonly title: string;
  readonly body: string;
  readonly plain_body: string;
  readonly deadline_at: string;
  readonly created_at: string;
};

it.effect("does not send again what the phone received, though a pass read it before", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const scout = yield* createBot("Scout");
    const link = yield* linkPhone(yield* pairPhone);
    yield* says(scout.id, "The build is green");
    const sent = yield* link.nextNotification;
    const [row] = yield* sql<DeliveryRow>`SELECT * FROM phone_deliveries`;
    assert.isDefined(row);

    yield* link.say({ type: "received", id: sent.id });
    yield* link.settled;
    assert.deepStrictEqual(yield* waiting, []);

    // As a pass that read it before the phone answered still holds it.
    yield* sql`INSERT INTO phone_deliveries ${sql.insert(row)}`;
    yield* delivered;
    assert.deepStrictEqual(yield* link.pending, []);
  }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect("words a notification as the settings say when it is sent, not when written", () =>
  Effect.gen(function* () {
    yield* notifications(true, true);
    const scout = yield* createBot("Scout");
    const phone = yield* pairPhone;
    const away = yield* linkPhone(phone);
    yield* away.hangUp;
    yield* away.ended;
    yield* says(scout.id, "The build is green");

    // Previews turned off while the phone was away: the plain words go.
    yield* notifications(true, false);
    const back = yield* linkPhone(phone);
    assert.strictEqual((yield* back.nextNotification).body, "Sent you a message");
    yield* back.hangUp;
    yield* back.ended;

    // Notifications turned off: nothing goes, and nothing is kept.
    yield* notifications(false, false);
    const off = yield* linkPhone(phone);
    yield* delivered;
    assert.deepStrictEqual(yield* off.pending, []);
    assert.deepStrictEqual(yield* waiting, []);
  }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect("drops a notification its phone did not take within the hour", () =>
  Effect.gen(function* () {
    const scout = yield* createBot("Scout");
    const phone = yield* pairPhone;
    const away = yield* linkPhone(phone);
    yield* away.hangUp;
    yield* away.ended;
    yield* says(scout.id, "The build is green");
    assert.strictEqual((yield* waiting).length, 1);

    yield* TestClock.adjust("1 hour");
    const back = yield* linkPhone(phone);
    yield* delivered;
    assert.deepStrictEqual(yield* back.pending, []);
    assert.deepStrictEqual(yield* waiting, []);
  }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect("keeps the newer of two links of one phone, and closes the older", () =>
  Effect.gen(function* () {
    const scout = yield* createBot("Scout");
    const phone = yield* pairPhone;
    const older = yield* linkPhone(phone);
    const newer = yield* linkPhone(phone);
    assert.strictEqual(yield* older.closed, PHONE_CLOSE_CODES.replaced);
    yield* older.ended;

    const entry = yield* says(scout.id, "The build is green");
    assert.strictEqual((yield* newer.nextNotification).data.entryId, entry.id);
  }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect("closes a link that does not begin with a hello of its version", () =>
  Effect.gen(function* () {
    const phone = yield* pairPhone;
    const devices = yield* Devices;
    const phoneOf = devices.list(phone).pipe(Effect.map(([device]) => device?.phone));

    const silent = yield* openLink(phone);
    yield* silent.say({ type: "ping" });
    assert.strictEqual(yield* silent.closed, PHONE_CLOSE_CODES.invalid);

    const other = yield* openLink(phone);
    yield* other.say({ type: "hello", protocol: PHONE_LINK_PROTOCOL_VERSION + 1, language: "en" });
    assert.strictEqual(yield* other.closed, PHONE_CLOSE_CODES.version);

    // Neither turned the link on.
    assert.isUndefined(yield* phoneOf);
  }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect("keeps one link of a phone waiting for its hello at a time, the newest", () =>
  Effect.gen(function* () {
    const phone = yield* pairPhone;
    const first = yield* openLink(phone);
    const second = yield* openLink(phone);
    assert.strictEqual(yield* first.closed, PHONE_CLOSE_CODES.replaced);

    yield* second.say({ type: "hello", protocol: PHONE_LINK_PROTOCOL_VERSION, language: "en" });
    yield* second.settled;
  }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect("passes over a frame it cannot read, and ends the link on one that long", () =>
  Effect.gen(function* () {
    const link = yield* linkPhone(yield* pairPhone);
    yield* link.sayText("x".repeat(PHONE_FRAME_LENGTH));
    yield* link.settled;
    yield* link.sayText("x".repeat(PHONE_FRAME_LENGTH + 1));
    assert.strictEqual(yield* link.closed, PHONE_CLOSE_CODES.invalid);
  }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect("takes a long answer only to a call that waits for one that long", () =>
  Effect.gen(function* () {
    const links = yield* PhoneLinks;
    const phone = yield* pairPhone;
    const link = yield* linkPhone(phone);
    const longer = (length: number) => ({ jpeg: "x".repeat(length) });

    const photo = yield* links
      .call(phone, { action: "photos.get", id: "photo-1" })
      .pipe(Effect.forkScoped({ startImmediately: true }));
    const asked = yield* link.nextCall;
    const image = longer(PHONE_ANSWER_LENGTH.text);
    yield* link.say({ type: "answer", id: asked.id, outcome: { _tag: "done", value: image } });
    assert.deepStrictEqual(yield* Fiber.join(photo), image);

    const location = yield* links
      .call(phone, { action: "location.current" })
      .pipe(Effect.forkScoped({ startImmediately: true }));
    const located = yield* link.nextCall;
    yield* link.say({
      type: "answer",
      id: located.id,
      outcome: { _tag: "done", value: longer(PHONE_ANSWER_LENGTH.text) },
    });
    assert.strictEqual(yield* link.closed, PHONE_CLOSE_CODES.invalid);
    assert.strictEqual((yield* Effect.flip(Fiber.join(location))).reason, "unanswered");
  }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect("closes a link that says nothing for too long", () =>
  Effect.gen(function* () {
    const link = yield* linkPhone(yield* pairPhone);
    yield* TestClock.adjust(`${PHONE_SILENCE_SECONDS - 1} seconds`);
    yield* link.settled;
    yield* TestClock.adjust(`${PHONE_SILENCE_SECONDS} seconds`);
    assert.strictEqual(yield* link.closed, PHONE_CLOSE_CODES.silent);
  }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect("stops keeping notifications for a phone that turns its link off or is revoked", () =>
  Effect.gen(function* () {
    const scout = yield* createBot("Scout");
    const turnedOff = yield* pairPhone;
    const revoked = yield* pairPhone;
    const off = yield* linkPhone(turnedOff);
    const gone = yield* linkPhone(revoked);
    yield* off.hangUp;
    yield* gone.hangUp;
    yield* says(scout.id, "The build is green");
    assert.strictEqual((yield* waiting).length, 2);

    const bye = yield* linkPhone(turnedOff);
    yield* bye.say({ type: "bye" });
    assert.strictEqual(yield* bye.closed, 1000);
    yield* (yield* DeviceAuth).revoke(revoked);
    assert.deepStrictEqual(yield* waiting, []);

    // Neither is told of what comes next.
    yield* says(scout.id, "Deployed");
    assert.deepStrictEqual(yield* waiting, []);
  }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);
