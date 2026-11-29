// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  BotId,
  DeviceId,
  EntryId,
  EntryKind,
  type EntryTarget,
  PhoneNotificationId,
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
import { PhoneLinks } from "./PhoneLinks.ts";

/** A delivery waiting for a phone whose link is open, with what sending it needs. */
const Waiting = Schema.Struct({
  id: PhoneNotificationId,
  entry_id: EntryId,
  device_id: DeviceId,
  title: Schema.String,
  body: Schema.String,
  plain_body: Schema.String,
  /** The kind of the entry it is about, whose notification names the channel. */
  kind: EntryKind,
  conversation_bot_id: Schema.NullOr(BotId),
  room_id: Schema.NullOr(RoomId),
});
const decodeWaiting = Schema.decodeUnknownEffect(Waiting);

/**
 * Sends the notifications `PhoneDeliveries` wrote over the phones' links
 * (`docs/architecture/server.md`, Notifications): a reconciler (decision
 * 0010) nudged when a delivery is written and when a link opens. Each open
 * link gets each of its phone's deliveries once, worded by the operator's
 * settings as they are at the send: none while notifications are off, which
 * ends them, and no preview while previews are off. A delivery ends when the
 * phone says it received it (`PhoneLinks`), or when its deadline passes;
 * until then a link that opens again sends it again, which the phone shows
 * in place of the one it may already show.
 */
export class PhoneWorker extends Context.Service<
  PhoneWorker,
  {
    /** One pass over the deliveries waiting for an open link. */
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

    const nextDeadline = SqlSchema.findAll({
      Request: Schema.Void,
      Result: Schema.Struct({ deadline: Schema.NullOr(Time) }),
      execute: () => sql`SELECT MIN(deadline_at) AS deadline FROM phone_deliveries`,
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
        for (const link of open) link.sent.clear();
        return;
      }
      const byDevice = new Map(open.map((link) => [link.deviceId, link]));
      const rows = yield* sql`
        SELECT d.id, d.entry_id, d.device_id, d.title, d.body, d.plain_body, e.kind,
          e.conversation_bot_id, e.room_id
        FROM phone_deliveries d JOIN entries e ON e.id = d.entry_id
        WHERE ${sql.in("d.device_id", [...byDevice.keys()])}
        ORDER BY d.created_at, d.id
      `.pipe(Effect.orDie);
      for (const row of rows) {
        // Read one by one, so a row that cannot be read waits alone, until its deadline.
        const waiting = yield* decodeWaiting(row).pipe(Effect.option);
        if (Option.isNone(waiting)) {
          yield* Effect.logWarning("A phone's notification cannot be read; it is not sent").pipe(
            Effect.annotateLogs({ deliveryId: typeof row["id"] === "string" ? row["id"] : "" }),
          );
          continue;
        }
        const delivery = waiting.value;
        const link = byDevice.get(delivery.device_id);
        if (link === undefined || link.sent.has(delivery.id)) continue;
        const { conversation_bot_id: botId, room_id: roomId } = delivery;
        const target: EntryTarget | null =
          botId !== null
            ? { _tag: "conversation", botId }
            : roomId !== null
              ? { _tag: "room", roomId }
              : null;
        if (target === null) return yield* Effect.die("An entry has a target");
        const kind = notificationKindOf(delivery.kind);
        if (kind === null) return yield* Effect.die("A delivery is about an entry that notifies");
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
          })
          .pipe(Effect.ignore);
      }
      // What a link marks as sent stays marked while its delivery is pending,
      // received or not: a pass that read a delivery before the phone said it
      // received it does not send it again. Once its row is gone, nothing can.
      const pending = new Set(
        rows.flatMap((row) => (typeof row["id"] === "string" ? [row["id"]] : [])),
      );
      for (const link of open) {
        for (const id of link.sent) if (!pending.has(id)) link.sent.delete(id);
      }
    });

    const pass = yield* onePassAtATime(
      Effect.gen(function* () {
        const outcome = passOutcome();
        yield* sql`DELETE FROM phone_deliveries WHERE deadline_at <= ${timeText(yield* DateTime.now)}`.pipe(
          Effect.orDie,
        );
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
