// SPDX-License-Identifier: AGPL-3.0-or-later
import { BotId, type ComputerGrant, ComputerSetup, Conflict, DeviceId } from "@j3-bots/contracts";
import * as Context from "effect/Context";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { json, Time } from "../persistence/columns.ts";

/**
 * A computer a bot may use: which device, by the name it was paired with,
 * what it last said of itself, and when its link was last heard from.
 */
export interface BotComputer {
  readonly deviceId: DeviceId;
  readonly name: string;
  readonly setup: ComputerSetup;
  readonly heardAt: DateTime.Utc;
}

const ComputerRow = Schema.Struct({
  device_id: DeviceId,
  name: Schema.String,
  setup_json: json(ComputerSetup),
  heard_at: Time,
});
const LinkRow = Schema.Struct({ linked_at: Time });
const BotRow = Schema.Struct({ bot_id: BotId });

/**
 * Which bots each computer lets use it over its link (decision 0143), as the
 * person chose in the desktop app on that computer. The choice lasts while
 * the computer's link is on: the person turning bots off there (its `bye`),
 * or revoking the device, takes it with the link's row; a link that only
 * dropped keeps it.
 */
export class ComputerAccess extends Context.Service<
  ComputerAccess,
  {
    /** What the server keeps of the computer for its app; none while its link is off. */
    readonly grantOf: (deviceId: DeviceId) => Effect.Effect<ComputerGrant | null>;
    /**
     * The bots that may use the computer, which take the place of those it
     * had (a bot that does not exist is passed over). Fails with
     * `Conflict("computer-link-off")` while the computer's link is off.
     */
    readonly setBots: (
      deviceId: DeviceId,
      botIds: ReadonlyArray<BotId>,
    ) => Effect.Effect<ComputerGrant, Conflict>;
    /** The computers whose link is on that let the bot use them, oldest paired first. */
    readonly computersFor: (botId: BotId) => Effect.Effect<ReadonlyArray<BotComputer>>;
    /** The bots that may use the computer, read before its link goes. */
    readonly botsOn: (deviceId: DeviceId) => Effect.Effect<ReadonlyArray<BotId>>;
    /** Says that what these bots may use changed, as when a computer's link went. */
    readonly announce: (botIds: ReadonlyArray<BotId>) => Effect.Effect<void>;
    /** Each bot whose computers may have changed, as they do: what lists its tools again. */
    readonly changed: Stream.Stream<BotId>;
  }
>()("@j3-bots/server/computer/ComputerAccess") {}

export const layer = Layer.effect(
  ComputerAccess,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const changes = yield* PubSub.unbounded<BotId>();

    const readLink = SqlSchema.findOneOption({
      Request: DeviceId,
      Result: LinkRow,
      execute: (deviceId) =>
        sql`SELECT linked_at FROM computer_links WHERE device_id = ${deviceId}`,
    });

    const readBots = SqlSchema.findAll({
      Request: DeviceId,
      Result: BotRow,
      execute: (deviceId) =>
        sql`SELECT bot_id FROM computer_bots WHERE device_id = ${deviceId} ORDER BY rowid`,
    });

    const grantOf = Effect.fn("ComputerAccess.grantOf")(function* (deviceId: DeviceId) {
      const link = yield* readLink(deviceId);
      if (Option.isNone(link)) return null;
      const bots = yield* readBots(deviceId);
      return {
        linkedAt: link.value.linked_at,
        botIds: bots.map(({ bot_id }) => bot_id),
      } satisfies ComputerGrant;
    }, Effect.orDie);

    const botsOn = (deviceId: DeviceId) =>
      readBots(deviceId).pipe(
        Effect.map((rows) => rows.map(({ bot_id }) => bot_id)),
        Effect.orDie,
      );

    const announce = (botIds: ReadonlyArray<BotId>) =>
      PubSub.publishAll(changes, new Set(botIds)).pipe(Effect.asVoid);

    const setBots = Effect.fn("ComputerAccess.setBots")(function* (
      deviceId: DeviceId,
      botIds: ReadonlyArray<BotId>,
    ) {
      const touched = yield* sql
        .withTransaction(
          Effect.gen(function* () {
            const linked = yield* sql`SELECT 1 FROM computer_links WHERE device_id = ${deviceId}`;
            if (linked.length === 0) return yield* new Conflict({ reason: "computer-link-off" });
            const before = yield* readBots(deviceId);
            yield* sql`DELETE FROM computer_bots WHERE device_id = ${deviceId}`;
            for (const botId of new Set(botIds)) {
              yield* sql`
                INSERT INTO computer_bots (device_id, bot_id)
                SELECT ${deviceId}, id FROM bots WHERE id = ${botId}
              `;
            }
            return [...before.map(({ bot_id }) => bot_id), ...botIds];
          }),
        )
        .pipe(Effect.catchTags({ SqlError: Effect.die, SchemaError: Effect.die }));
      yield* announce(touched);
      const grant = yield* grantOf(deviceId);
      // The link went between the write and the read: as if it had been off.
      if (grant === null) return yield* new Conflict({ reason: "computer-link-off" });
      return grant;
    });

    const readComputers = SqlSchema.findAll({
      Request: BotId,
      Result: ComputerRow,
      execute: (botId) => sql`
        SELECT d.id AS device_id, d.name, c.setup_json, c.heard_at
        FROM computer_bots b
        JOIN computer_links c ON c.device_id = b.device_id
        JOIN devices d ON d.id = b.device_id
        WHERE b.bot_id = ${botId} AND d.revoked_at IS NULL
        ORDER BY d.paired_at, d.rowid
      `,
    });

    const computersFor = (botId: BotId) =>
      readComputers(botId).pipe(
        Effect.map((rows) =>
          rows.map((row): BotComputer => ({
            deviceId: row.device_id,
            name: row.name,
            setup: row.setup_json,
            heardAt: row.heard_at,
          })),
        ),
        Effect.orDie,
      );

    return ComputerAccess.of({
      grantOf,
      setBots,
      computersFor,
      botsOn,
      announce,
      changed: Stream.fromPubSub(changes),
    });
  }),
);
