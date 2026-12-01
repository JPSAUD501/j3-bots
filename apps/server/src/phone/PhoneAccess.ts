// SPDX-License-Identifier: AGPL-3.0-or-later
import { DeviceId } from "@j3-bots/contracts";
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

/** A phone bots may use: which device, by the name it was paired with, and when its link was last heard from. */
export interface BotPhone {
  readonly deviceId: DeviceId;
  readonly name: string;
  readonly heardAt: DateTime.Utc;
}

const PhoneRow = Schema.Struct({ device_id: DeviceId, name: Schema.String, heard_at: Time });

/**
 * The phones bots may use over their links (decision 0148): every bot may
 * use each phone whose link is on, from its first `hello` until its `bye` or
 * the device's revocation, for whatever Android lets the app do there. A
 * link that only dropped keeps it, out of reach.
 */
export class PhoneAccess extends Context.Service<
  PhoneAccess,
  {
    /** The phones whose link is on, oldest paired first. */
    readonly phones: Effect.Effect<ReadonlyArray<BotPhone>>;
    /** Says that the phones changed, as when one's link came or went. */
    readonly announce: Effect.Effect<void>;
    /** Once each time the phones may have changed: every bot's tools are listed again. */
    readonly changed: Stream.Stream<void>;
  }
>()("@j3-bots/server/phone/PhoneAccess") {}

export const layer = Layer.effect(
  PhoneAccess,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const changes = yield* PubSub.unbounded<void>();

    const readPhones = SqlSchema.findAll({
      Request: Schema.Void,
      Result: PhoneRow,
      execute: () => sql`
        SELECT d.id AS device_id, d.name, p.heard_at
        FROM phone_links p
        JOIN devices d ON d.id = p.device_id
        WHERE d.revoked_at IS NULL
        ORDER BY d.paired_at, d.rowid
      `,
    });

    const phones = readPhones(undefined).pipe(
      Effect.map((rows) =>
        rows.map((row): BotPhone => ({
          deviceId: row.device_id,
          name: row.name,
          heardAt: row.heard_at,
        })),
      ),
      Effect.orDie,
    );

    return PhoneAccess.of({
      phones,
      announce: PubSub.publish(changes, undefined).pipe(Effect.asVoid),
      changed: Stream.fromPubSub(changes),
    });
  }),
);
