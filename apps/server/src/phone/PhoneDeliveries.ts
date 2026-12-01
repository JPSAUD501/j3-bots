// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type AppTarget,
  type BotId,
  DeviceId,
  type EntryOrder,
  Language,
  LANGUAGES,
} from "@j3-bots/contracts";
import { createI18n, type I18n, notificationText } from "@j3-bots/i18n";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { Ids } from "../Ids.ts";
import { timeText } from "../persistence/columns.ts";
import type { Recipients } from "../presence/Presence.ts";
import { Signals } from "../turns/Signals.ts";

/**
 * How long a notification may wait for its phone's link. Past that, what it
 * says is old, and the roster shows the entry unread anyway.
 */
const SEND_WINDOW = Duration.hours(1);

/**
 * How long a phone may take to hear that a conversation was read. What it
 * shows of it stays until then, so this outlasts a phone left off for a
 * night; past it, the person has seen it there or swiped it away.
 */
const DISMISS_WINDOW = Duration.hours(24);

/** The key a dismissal is kept under: one per phone and target. */
const targetKey = (target: AppTarget) =>
  target._tag === "conversation" ? `bot:${target.botId}` : `room:${target.roomId}`;

const Name = Schema.Struct({ name: Schema.String });
const BotName = Schema.Struct({ name: Schema.String, title: Schema.String });

const Linked = Schema.Struct({ device_id: DeviceId, language: Language });
const decodeLinked = Schema.decodeUnknownEffect(Linked);

/**
 * The notifications to send over phones' links (`docs/architecture/server.md`,
 * Notifications). Each phone an entry's notification reaches gets one
 * delivery, written in the transaction that adds the entry and worded then,
 * in the language the phone's app said it shows: it says what the operator's
 * settings allowed at that moment, a preview included only if they allowed
 * previews, and keeps the same words without the preview for a send made
 * after previews were turned off. The delivery worker (`PhoneWorker`) sends
 * them.
 */
export class PhoneDeliveries extends Context.Service<
  PhoneDeliveries,
  {
    /**
     * Writes a delivery for each phone of `recipients`, through the current
     * transaction, and nudges the worker once it commits. None for a bot or
     * room that has no name to show, nor for a phone's link that cannot be
     * read. Fails only with a defect: the entry's append keeps it from
     * costing the entry (`Entries`).
     */
    readonly record: (recipients: Recipients) => Effect.Effect<void>;
    /**
     * That `target` was read up to `through`, on any device (decision 0147),
     * through the current transaction: the deliveries of its messages up to
     * there that no phone took yet are not sent, and each phone whose link
     * is on is told to take back what it shows of them; the worker is
     * nudged once it commits. A card's delivery stays: it waits on the
     * person whether or not they read.
     */
    readonly dismiss: (target: AppTarget, through: EntryOrder) => Effect.Effect<void>;
  }
>()("@j3-bots/server/phone/PhoneDeliveries") {}

export const layer = Layer.effect(
  PhoneDeliveries,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const ids = yield* Ids;
    const signals = yield* Signals;
    const catalogs = new Map<Language, I18n>(
      LANGUAGES.map((language) => [language, createI18n(language)]),
    );

    const botName = SqlSchema.findOneOption({
      Request: Schema.String,
      Result: BotName,
      execute: (id) => sql`SELECT name, title FROM bots WHERE id = ${id}`,
    });
    const roomName = SqlSchema.findOneOption({
      Request: Schema.String,
      Result: Name,
      execute: (id) => sql`SELECT name FROM rooms WHERE id = ${id}`,
    });

    const linkedPhones = SqlSchema.findAll({
      Request: Schema.Void,
      Result: Schema.Struct({ device_id: DeviceId }),
      execute: () => sql`SELECT device_id FROM phone_links`,
    });

    const record = Effect.fn("PhoneDeliveries.record")(function* (recipients: Recipients) {
      if (recipients.phones.length === 0) return;
      const { notification } = recipients;
      // The bot the notification is from, and the bot of a routine's step it names.
      const stepBotId = notification.routine?.stepBotId ?? null;
      const botNames = new Map<string, typeof BotName.Type>();
      for (const id of stepBotId === null
        ? [notification.botId]
        : [notification.botId, stepBotId]) {
        const found = yield* botName(id);
        if (Option.isSome(found)) botNames.set(id, found.value);
      }
      const { target } = notification;
      const room = target._tag === "room" ? yield* roomName(target.roomId) : Option.none();
      const names = {
        botName: (id: BotId) => botNames.get(id)?.name ?? null,
        botTitle: (id: BotId) => botNames.get(id)?.title ?? "",
        roomName: () => Option.getOrNull(Option.map(room, ({ name }) => name)),
      };
      const now = yield* DateTime.now;
      const at = timeText(now);
      const deadline = timeText(DateTime.addDuration(now, SEND_WINDOW));
      // Read one by one, so a link that cannot be read is skipped alone.
      const links = yield* sql`
        SELECT device_id, language FROM phone_links
        WHERE ${sql.in("device_id", recipients.phones)}
      `;
      let written = false;
      for (const row of links) {
        const linked = yield* decodeLinked(row).pipe(Effect.option);
        const catalog = Option.flatMap(linked, ({ language }) =>
          Option.fromNullishOr(catalogs.get(language)),
        );
        if (Option.isNone(linked) || Option.isNone(catalog)) {
          yield* Effect.logWarning("A phone's link cannot be read; it is not notified").pipe(
            Effect.annotateLogs({
              entryId: notification.entryId,
              deviceId: typeof row["device_id"] === "string" ? row["device_id"] : null,
            }),
          );
          continue;
        }
        const text = notificationText(notification, names, catalog.value);
        if (text === null) continue;
        const plain =
          notification.preview === null && notification.browserHelp === null
            ? text
            : notificationText(
                { ...notification, preview: null, browserHelp: null },
                names,
                catalog.value,
              );
        if (plain === null) continue;
        yield* sql`
          INSERT INTO phone_deliveries (
            id, entry_id, device_id, title, body, plain_body, message_text, deadline_at,
            created_at
          ) VALUES (
            ${yield* ids.make("phone")}, ${notification.entryId}, ${linked.value.device_id},
            ${text.title}, ${text.body}, ${plain.body}, ${recipients.messageText}, ${deadline},
            ${at}
          )
          -- A routine run's card notifies again when it needs the operator again:
          -- a fresh delivery takes the earlier one's place, under a new id, so
          -- the phone's word that it received the earlier one ends nothing.
          ON CONFLICT (entry_id, device_id) DO UPDATE SET
            id = excluded.id, title = excluded.title, body = excluded.body,
            plain_body = excluded.plain_body, message_text = excluded.message_text,
            deadline_at = excluded.deadline_at, created_at = excluded.created_at
        `;
        if (!written) yield* sql.afterCommit(signals.phone.fire);
        written = true;
      }
    }, Effect.orDie);

    const dismiss = Effect.fn("PhoneDeliveries.dismiss")(function* (
      target: AppTarget,
      through: EntryOrder,
    ) {
      const where =
        target._tag === "conversation"
          ? sql`conversation_bot_id = ${target.botId}`
          : sql`room_id = ${target.roomId}`;
      yield* sql`
        DELETE FROM phone_deliveries WHERE entry_id IN (
          SELECT id FROM entries WHERE ${where} AND kind = 'message' AND position <= ${through}
        )
      `;
      const linked = yield* linkedPhones(undefined);
      if (linked.length === 0) return;
      const now = yield* DateTime.now;
      const at = timeText(now);
      const deadline = timeText(DateTime.addDuration(now, DISMISS_WINDOW));
      const botId = target._tag === "conversation" ? target.botId : null;
      const roomId = target._tag === "room" ? target.roomId : null;
      for (const { device_id: deviceId } of linked) {
        // A later read takes an earlier one's place, under a new id, so the
        // phone's word that it took the earlier one ends nothing.
        yield* sql`
          INSERT INTO phone_dismissals (
            id, device_id, conversation_bot_id, room_id, target_key, through, deadline_at,
            created_at
          ) VALUES (
            ${yield* ids.make("phone")}, ${deviceId}, ${botId}, ${roomId},
            ${targetKey(target)}, ${through}, ${deadline}, ${at}
          )
          ON CONFLICT (device_id, target_key) DO UPDATE SET
            id = excluded.id, through = MAX(phone_dismissals.through, excluded.through),
            deadline_at = excluded.deadline_at, created_at = excluded.created_at
        `;
      }
      yield* sql.afterCommit(signals.phone.fire);
    }, Effect.orDie);

    return PhoneDeliveries.of({ record, dismiss });
  }),
);
