// SPDX-License-Identifier: AGPL-3.0-or-later
import { ComputerSetup, DeviceId } from "@j3-bots/contracts";
import * as Context from "effect/Context";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { json, Time } from "../persistence/columns.ts";

/**
 * A computer bots may use: which device, by the name it was paired with,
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

/**
 * The computers bots may use over their links (decision 0148): every bot may
 * use each computer whose link is on, from its first `hello` until its `bye`
 * or the device's revocation. A link that only dropped keeps it, out of reach.
 */
export class ComputerAccess extends Context.Service<
  ComputerAccess,
  {
    /** The computers whose link is on, oldest paired first. */
    readonly computers: Effect.Effect<ReadonlyArray<BotComputer>>;
    /** Says that the computers changed, as when one's link came or went. */
    readonly announce: Effect.Effect<void>;
    /** Once each time the computers may have changed: every bot's tools are listed again. */
    readonly changed: Stream.Stream<void>;
  }
>()("@j3-bots/server/computer/ComputerAccess") {}

export const layer = Layer.effect(
  ComputerAccess,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const changes = yield* PubSub.unbounded<void>();

    const readComputers = SqlSchema.findAll({
      Request: Schema.Void,
      Result: ComputerRow,
      execute: () => sql`
        SELECT d.id AS device_id, d.name, c.setup_json, c.heard_at
        FROM computer_links c
        JOIN devices d ON d.id = c.device_id
        WHERE d.revoked_at IS NULL
        ORDER BY d.paired_at, d.rowid
      `,
    });

    const computers = readComputers(undefined).pipe(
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
      computers,
      announce: PubSub.publish(changes, undefined).pipe(Effect.asVoid),
      changed: Stream.fromPubSub(changes),
    });
  }),
);
