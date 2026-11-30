// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  BotId,
  Conflict,
  DeviceId,
  PHONE_ABILITIES,
  PhoneAbility,
  type PhoneAbilityGrant,
} from "@j3-bots/contracts";
import * as Context from "effect/Context";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { Time } from "../persistence/columns.ts";

/** A phone a bot may use an ability on: which device, by the name it was paired with, and when its link was last heard from. */
export interface AbilityPhone {
  readonly deviceId: DeviceId;
  readonly name: string;
  readonly heardAt: DateTime.Utc;
}

const GrantRow = Schema.Struct({ ability: PhoneAbility, bot_id: Schema.NullOr(BotId) });
const PhoneRow = Schema.Struct({ device_id: DeviceId, name: Schema.String, heard_at: Time });
const AbilityRow = Schema.Struct({ ability: PhoneAbility });
const BotRow = Schema.Struct({ bot_id: BotId });

/** Each ability on, in `PHONE_ABILITIES`' order, with its bots. */
const grantsOf = (rows: ReadonlyArray<typeof GrantRow.Type>): ReadonlyArray<PhoneAbilityGrant> =>
  PHONE_ABILITIES.flatMap((ability) => {
    const own = rows.filter((row) => row.ability === ability);
    return own.length === 0
      ? []
      : [{ ability, botIds: own.flatMap(({ bot_id }) => (bot_id === null ? [] : [bot_id])) }];
  });

/**
 * What each phone lets bots use over its link (decision 0131): the abilities
 * the person turned on there, in the app on that phone, and the bots that
 * may use each. An ability lasts while the phone's link is on: turning the
 * link off, or revoking the device, takes every one with it.
 */
export class PhoneAbilities extends Context.Service<
  PhoneAbilities,
  {
    /** The device's abilities on, with their bots; none while its link is off. */
    readonly of: (deviceId: DeviceId) => Effect.Effect<ReadonlyArray<PhoneAbilityGrant>>;
    /**
     * Turns the ability on for `botIds`, which take the place of those it
     * had (a bot that does not exist is passed over), or off with null.
     * Fails with `Conflict("phone-link-off")` while the device's link is off.
     */
    readonly set: (
      deviceId: DeviceId,
      ability: PhoneAbility,
      botIds: ReadonlyArray<BotId> | null,
    ) => Effect.Effect<ReadonlyArray<PhoneAbilityGrant>, Conflict>;
    /** The phones whose link is on that let the bot use the ability, oldest paired first. */
    readonly phonesFor: (
      botId: BotId,
      ability: PhoneAbility,
    ) => Effect.Effect<ReadonlyArray<AbilityPhone>>;
    /** The abilities the bot may use on some phone. */
    readonly abilitiesOf: (botId: BotId) => Effect.Effect<ReadonlySet<PhoneAbility>>;
    /** The bots that may use something on the device, read before its link goes. */
    readonly botsOn: (deviceId: DeviceId) => Effect.Effect<ReadonlyArray<BotId>>;
    /** Says that what these bots may use on a phone changed, as when its link went. */
    readonly announce: (botIds: ReadonlyArray<BotId>) => Effect.Effect<void>;
    /** Each bot whose abilities may have changed, as they do: what lists its tools again. */
    readonly changed: Stream.Stream<BotId>;
  }
>()("@j3-bots/server/phone/PhoneAbilities") {}

export const layer = Layer.effect(
  PhoneAbilities,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const changes = yield* PubSub.unbounded<BotId>();

    const readGrants = SqlSchema.findAll({
      Request: DeviceId,
      Result: GrantRow,
      execute: (deviceId) => sql`
        SELECT a.ability, b.bot_id
        FROM phone_abilities a
        LEFT JOIN phone_ability_bots b ON b.device_id = a.device_id AND b.ability = a.ability
        WHERE a.device_id = ${deviceId}
        ORDER BY b.rowid
      `,
    });

    const readBotsOn = SqlSchema.findAll({
      Request: DeviceId,
      Result: BotRow,
      execute: (deviceId) =>
        sql`SELECT DISTINCT bot_id FROM phone_ability_bots WHERE device_id = ${deviceId}`,
    });

    const readAbilityBots = SqlSchema.findAll({
      Request: Schema.Struct({ deviceId: DeviceId, ability: PhoneAbility }),
      Result: BotRow,
      execute: ({ deviceId, ability }) => sql`
        SELECT bot_id FROM phone_ability_bots WHERE device_id = ${deviceId} AND ability = ${ability}
      `,
    });

    const of = (deviceId: DeviceId) =>
      readGrants(deviceId).pipe(Effect.map(grantsOf), Effect.orDie);

    const botsOn = (deviceId: DeviceId) =>
      readBotsOn(deviceId).pipe(
        Effect.map((rows) => rows.map(({ bot_id }) => bot_id)),
        Effect.orDie,
      );

    const announce = (botIds: ReadonlyArray<BotId>) =>
      PubSub.publishAll(changes, new Set(botIds)).pipe(Effect.asVoid);

    const set = Effect.fn("PhoneAbilities.set")(function* (
      deviceId: DeviceId,
      ability: PhoneAbility,
      botIds: ReadonlyArray<BotId> | null,
    ) {
      const touched = yield* sql
        .withTransaction(
          Effect.gen(function* () {
            const linked = yield* sql`SELECT 1 FROM phone_links WHERE device_id = ${deviceId}`;
            if (linked.length === 0) return yield* new Conflict({ reason: "phone-link-off" });
            const before = yield* readAbilityBots({ deviceId, ability });
            yield* sql`
              DELETE FROM phone_abilities WHERE device_id = ${deviceId} AND ability = ${ability}
            `;
            if (botIds !== null) {
              yield* sql`INSERT INTO phone_abilities (device_id, ability) VALUES (${deviceId}, ${ability})`;
              for (const botId of new Set(botIds)) {
                yield* sql`
                  INSERT INTO phone_ability_bots (device_id, ability, bot_id)
                  SELECT ${deviceId}, ${ability}, id FROM bots WHERE id = ${botId}
                `;
              }
            }
            return [...before.map(({ bot_id }) => bot_id), ...(botIds ?? [])];
          }),
        )
        .pipe(Effect.catchTags({ SqlError: Effect.die, SchemaError: Effect.die }));
      yield* announce(touched);
      return yield* of(deviceId);
    });

    const readPhones = SqlSchema.findAll({
      Request: Schema.Struct({ botId: BotId, ability: PhoneAbility }),
      Result: PhoneRow,
      execute: ({ botId, ability }) => sql`
        SELECT d.id AS device_id, d.name, p.heard_at
        FROM phone_ability_bots b
        JOIN phone_links p ON p.device_id = b.device_id
        JOIN devices d ON d.id = b.device_id
        WHERE b.bot_id = ${botId} AND b.ability = ${ability}
        ORDER BY d.paired_at, d.rowid
      `,
    });

    const phonesFor = (botId: BotId, ability: PhoneAbility) =>
      readPhones({ botId, ability }).pipe(
        Effect.map((rows) =>
          rows.map((row): AbilityPhone => ({
            deviceId: row.device_id,
            name: row.name,
            heardAt: row.heard_at,
          })),
        ),
        Effect.orDie,
      );

    const readAbilities = SqlSchema.findAll({
      Request: BotId,
      Result: AbilityRow,
      execute: (botId) =>
        sql`SELECT DISTINCT ability FROM phone_ability_bots WHERE bot_id = ${botId}`,
    });

    const abilitiesOf = (botId: BotId) =>
      readAbilities(botId).pipe(
        Effect.map(
          (rows): ReadonlySet<PhoneAbility> => new Set(rows.map(({ ability }) => ability)),
        ),
        Effect.orDie,
      );

    return PhoneAbilities.of({
      of,
      set,
      phonesFor,
      abilitiesOf,
      botsOn,
      announce,
      changed: Stream.fromPubSub(changes),
    });
  }),
);
