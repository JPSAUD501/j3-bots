// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type AppTarget,
  BotId,
  DeviceId,
  EntryId,
  EntryKind,
  EntryOrder,
  type PhoneFaceKey,
  type PhoneMessage,
  PhoneNotificationId,
  type PhoneSender,
  RoomId,
} from "@j3-bots/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { Time, timeText } from "../persistence/columns.ts";
import { notificationKindOf } from "../presence/Presence.ts";
import { SettingsStore } from "../settings/SettingsStore.ts";
import { onePassAtATime, passOutcome, reconcileWithoutEngine } from "../turns/reconciler.ts";
import { Signals } from "../turns/Signals.ts";
import { PhoneFaces } from "./PhoneFaces.ts";
import { PhoneLinks } from "./PhoneLinks.ts";

/** A delivery waiting for a phone whose link is open, with what sending it needs. */
const Waiting = Schema.Struct({
  id: PhoneNotificationId,
  entry_id: EntryId,
  device_id: DeviceId,
  title: Schema.String,
  body: Schema.String,
  plain_body: Schema.String,
  message_text: Schema.NullOr(Schema.String),
  /** The kind of the entry it is about, whose notification names the channel. */
  kind: EntryKind,
  conversation_bot_id: Schema.NullOr(BotId),
  room_id: Schema.NullOr(RoomId),
  position: EntryOrder,
  created_at: Time,
  author_bot_id: Schema.NullOr(BotId),
  author_name: Schema.NullOr(Schema.String),
  room_name: Schema.NullOr(Schema.String),
});
const decodeWaiting = Schema.decodeUnknownEffect(Waiting);

/** A dismissal waiting for a phone whose link is open. */
const Dismissal = Schema.Struct({
  id: PhoneNotificationId,
  device_id: DeviceId,
  conversation_bot_id: Schema.NullOr(BotId),
  room_id: Schema.NullOr(RoomId),
  through: EntryOrder,
});
const decodeDismissal = Schema.decodeUnknownEffect(Dismissal);

const targetOf = (botId: BotId | null, roomId: RoomId | null): AppTarget | null =>
  botId !== null
    ? { _tag: "conversation", botId }
    : roomId !== null
      ? { _tag: "room", roomId }
      : null;

const idOf = (row: Record<string, unknown>) => (typeof row["id"] === "string" ? row["id"] : "");

/**
 * Sends the notifications `PhoneDeliveries` wrote over the phones' links
 * (`docs/architecture/server.md`, Notifications): a reconciler (decision
 * 0010) nudged when a delivery or a dismissal is written and when a link
 * opens. Each open link gets each of its phone's deliveries once, worded by
 * the operator's settings as they are at the send: none while notifications
 * are off, which ends them, and no preview while previews are off. To a
 * phone with `messaging` (decision 0147), a notification also names the bot
 * it is from, and one about a message carries it, its words only while
 * previews are on; and the phone hears each dismissal of what it may show. A
 * delivery or dismissal ends when the phone says it received it
 * (`PhoneLinks`), or when its deadline passes; until then a link that opens
 * again sends it again, which the phone shows in place of the one it may
 * already show.
 */
export class PhoneWorker extends Context.Service<
  PhoneWorker,
  {
    /** One pass over the deliveries and dismissals waiting for an open link. */
    readonly deliverPending: Effect.Effect<void>;
  }
>()("@j3-bots/server/phone/PhoneWorker") {}

export const layer = Layer.effect(
  PhoneWorker,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const settings = yield* SettingsStore;
    const signals = yield* Signals;
    const links = yield* PhoneLinks;
    const faces = yield* PhoneFaces;

    const nextDeadline = SqlSchema.findAll({
      Request: Schema.Void,
      Result: Schema.Struct({ deadline: Schema.NullOr(Time) }),
      execute: () => sql`
        SELECT MIN(deadline) AS deadline FROM (
          SELECT MIN(deadline_at) AS deadline FROM phone_deliveries
          UNION ALL
          SELECT MIN(deadline_at) AS deadline FROM phone_dismissals
        )
      `,
    })(undefined).pipe(
      Effect.map(([row]) => row?.deadline ?? null),
      Effect.orDie,
    );

    const send = Effect.fn("PhoneWorker.send")(function* () {
      const open = yield* links.open;
      if (open.length === 0) return;
      const { notifications } = yield* settings.get;
      if (!notifications.enabled) {
        yield* sql`DELETE FROM phone_deliveries`.pipe(Effect.orDie);
      }
      const byDevice = new Map(open.map((link) => [link.deviceId, link]));
      const devices = [...byDevice.keys()];
      const rows = notifications.enabled
        ? yield* sql`
            SELECT d.id, d.entry_id, d.device_id, d.title, d.body, d.plain_body, d.message_text,
              e.kind, e.conversation_bot_id, e.room_id, e.position, e.created_at, e.author_bot_id,
              b.name AS author_name, r.name AS room_name
            FROM phone_deliveries d
            JOIN entries e ON e.id = d.entry_id
            LEFT JOIN bots b ON b.id = e.author_bot_id
            LEFT JOIN rooms r ON r.id = e.room_id
            WHERE ${sql.in("d.device_id", devices)}
            ORDER BY d.created_at, d.id
          `.pipe(Effect.orDie)
        : [];
      // Each face's key once a pass, however many notifications name it.
      const botFaces = new Map<BotId, Option.Option<PhoneFaceKey>>();
      const roomFaces = new Map<RoomId, Option.Option<PhoneFaceKey>>();
      const botFace = Effect.fnUntraced(function* (botId: BotId) {
        const known = botFaces.get(botId);
        if (known !== undefined) return known;
        const key = yield* faces.botKey(botId);
        botFaces.set(botId, key);
        return key;
      });
      const roomFace = Effect.fnUntraced(function* (roomId: RoomId) {
        const known = roomFaces.get(roomId);
        if (known !== undefined) return known;
        const key = yield* faces.roomKey(roomId);
        roomFaces.set(roomId, key);
        return key;
      });

      /** A message's room, by its name and face; null in a bot's conversation, none for a room gone. */
      const roomOf = Effect.fnUntraced(function* (delivery: typeof Waiting.Type) {
        if (delivery.room_id === null) return Option.some(null);
        const { room_name: name } = delivery;
        if (name === null) return Option.none();
        const face = yield* roomFace(delivery.room_id);
        return Option.map(face, (key) => ({ name, face: key }));
      });

      for (const row of rows) {
        // Read one by one, so a row that cannot be read waits alone, until its deadline.
        const waiting = yield* decodeWaiting(row).pipe(Effect.option);
        if (Option.isNone(waiting)) {
          yield* Effect.logWarning("A phone's notification cannot be read; it is not sent").pipe(
            Effect.annotateLogs({ deliveryId: idOf(row) }),
          );
          continue;
        }
        const delivery = waiting.value;
        const link = byDevice.get(delivery.device_id);
        if (link === undefined || link.sent.has(delivery.id)) continue;
        const target = targetOf(delivery.conversation_bot_id, delivery.room_id);
        if (target === null) return yield* Effect.die("An entry has a target");
        const kind = notificationKindOf(delivery.kind);
        if (kind === null) return yield* Effect.die("A delivery is about an entry that notifies");

        let from: PhoneSender | null = null;
        let message: PhoneMessage | null = null;
        if (link.messaging && delivery.author_bot_id !== null && delivery.author_name !== null) {
          const face = yield* botFace(delivery.author_bot_id);
          if (Option.isSome(face)) {
            from = { botId: delivery.author_bot_id, name: delivery.author_name, face: face.value };
          }
          const room = kind === "message" ? yield* roomOf(delivery) : Option.none();
          // A room's message whose room is gone shows as any other notification does.
          if (from !== null && Option.isSome(room)) {
            message = {
              order: delivery.position,
              at: delivery.created_at,
              // Never words the operator turned off since it was written.
              text: notifications.previews ? delivery.message_text : null,
              room: room.value,
            };
          }
        }

        link.sent.add(delivery.id);
        // A link that closed meanwhile sends nothing; the next one sends it.
        yield* link
          .send({
            type: "notify",
            id: delivery.id,
            kind,
            title: delivery.title,
            // Never a preview the operator turned off since it was written.
            body: notifications.previews ? delivery.body : delivery.plain_body,
            data: { deviceId: delivery.device_id, target, entryId: delivery.entry_id },
            ...(from === null ? {} : { from }),
            ...(message === null ? {} : { message }),
          })
          .pipe(Effect.ignore);
      }

      // Only a phone that can take back what it shows hears of a read.
      const messaging = open.filter((link) => link.messaging).map((link) => link.deviceId);
      const dismissals =
        messaging.length === 0
          ? []
          : yield* sql`
              SELECT id, device_id, conversation_bot_id, room_id, through
              FROM phone_dismissals
              WHERE ${sql.in("device_id", messaging)}
              ORDER BY created_at, id
            `.pipe(Effect.orDie);
      for (const row of dismissals) {
        const read = yield* decodeDismissal(row).pipe(Effect.option);
        if (Option.isNone(read)) {
          yield* Effect.logWarning("A phone's dismissal cannot be read; it is not sent").pipe(
            Effect.annotateLogs({ dismissalId: idOf(row) }),
          );
          continue;
        }
        const dismissal = read.value;
        const link = byDevice.get(dismissal.device_id);
        if (link === undefined || link.sent.has(dismissal.id)) continue;
        const target = targetOf(dismissal.conversation_bot_id, dismissal.room_id);
        if (target === null) return yield* Effect.die("A dismissal has a target");
        link.sent.add(dismissal.id);
        yield* link
          .send({ type: "dismiss", id: dismissal.id, target, through: dismissal.through })
          .pipe(Effect.ignore);
      }

      // What a link marks as sent stays marked while it is pending, received
      // or not: a pass that read it before the phone said it received it
      // does not send it again. Once its row is gone, nothing can.
      const pending = new Set([...rows, ...dismissals].map(idOf));
      for (const link of open) {
        for (const id of link.sent) if (!pending.has(id)) link.sent.delete(id);
      }
    });

    const pass = yield* onePassAtATime(
      Effect.gen(function* () {
        const outcome = passOutcome();
        const now = timeText(yield* DateTime.now);
        yield* sql`DELETE FROM phone_deliveries WHERE deadline_at <= ${now}`.pipe(Effect.orDie);
        yield* sql`DELETE FROM phone_dismissals WHERE deadline_at <= ${now}`.pipe(Effect.orDie);
        yield* send();
        outcome.until(yield* nextDeadline);
        return outcome.done();
      }).pipe(Effect.withSpan("PhoneWorker.deliverPending")),
    );

    yield* Effect.forkScoped(
      reconcileWithoutEngine({ name: "The phone worker", pass, signal: signals.phone }),
    );

    return PhoneWorker.of({ deliverPending: Effect.asVoid(pass) });
  }),
);
