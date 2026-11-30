// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  BotAppId,
  BotId,
  Conflict,
  MAX_PINS,
  type PinKey,
  pinKeyText,
  PinsVersion,
  RoomId,
} from "@j3-bots/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { ChangeLog } from "../persistence/ChangeLog.ts";

/** What a change to the strip did: what came in, what went out, and whether what stayed moved. */
export interface PinChange {
  readonly pinned: ReadonlyArray<PinKey>;
  readonly unpinned: ReadonlyArray<PinKey>;
  readonly moved: boolean;
}

const isBotId = Schema.is(BotId);
const isRoomId = Schema.is(RoomId);
const isAppId = Schema.is(BotAppId);

/** The key a `pins` row stores, read back; null for one no build of this server writes. */
const pinKeyOf = (text: string): PinKey | null => {
  const at = text.indexOf(":");
  const kind = text.slice(0, at);
  const id = text.slice(at + 1);
  if (kind === "bot" && isBotId(id)) return { _tag: "bot", botId: id };
  if (kind === "room" && isRoomId(id)) return { _tag: "room", roomId: id };
  if (kind === "app" && isAppId(id)) return { _tag: "app", appId: id };
  return null;
};

/**
 * The SQL that reads whether the row of `table` is pinned, as a `pinned`
 * column: the bot, room or app is in the strip. `table` is the name or
 * alias its query reads it under, and `kind` its key's prefix.
 */
export const pinnedColumn = (kind: PinKey["_tag"], table: string): string =>
  `EXISTS (SELECT 1 FROM pins WHERE pins.key = '${kind}:' || ${table}.id) AS pinned`;

/**
 * The Pinned strip, as the `pins` table keeps it (decision 0132). Writes run
 * inside the caller's transaction and signal the roster, and the bots and
 * rooms whose pin they change, once it commits. Whether something may be
 * pinned is its caller's to check.
 */
export class PinStore extends Context.Service<
  PinStore,
  {
    /** The strip, first to last. */
    readonly list: Effect.Effect<ReadonlyArray<PinKey>>;
    /** The strip with its version, read together. */
    readonly strip: Effect.Effect<{
      readonly pins: ReadonlyArray<PinKey>;
      readonly version: PinsVersion;
    }>;
    /**
     * Pins `key` at the end of the strip, or unpins it. Whether it changed
     * anything. `Conflict("pins-full")` for one more than the strip holds.
     */
    readonly set: (key: PinKey, pinned: boolean) => Effect.Effect<boolean, Conflict>;
    /** Makes the strip `pins`, first to last: what it leaves out is unpinned. */
    readonly replace: (pins: ReadonlyArray<PinKey>) => Effect.Effect<PinChange>;
  }
>()("@j3-bots/server/pins/PinStore") {}

export const layer = Layer.effect(
  PinStore,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const changes = yield* ChangeLog;

    const stripRow = SqlSchema.findOne({
      Request: Schema.Void,
      Result: Schema.Struct({
        version: PinsVersion,
        keys: Schema.fromJsonString(Schema.Array(Schema.String)),
      }),
      execute: () => sql`
        SELECT version,
          (SELECT json_group_array(key ORDER BY position, key) FROM pins) AS keys
        FROM pin_strip
      `,
    });
    const strip = stripRow(undefined).pipe(
      Effect.orDie,
      Effect.map(({ version, keys }) => ({
        version,
        pins: keys.flatMap((key) => {
          const pin = pinKeyOf(key);
          return pin === null ? [] : [pin];
        }),
      })),
    );
    const list = Effect.map(strip, ({ pins }) => pins);

    /** Tells the roster the strip changed, and each bot and room whose pin did. */
    const signal = Effect.fn("PinStore.signal")(function* (keys: ReadonlyArray<PinKey>) {
      yield* changes.touch({ _tag: "pins" });
      for (const key of keys) {
        if (key._tag === "bot") yield* changes.touch({ _tag: "bot", botId: key.botId });
        if (key._tag === "room") yield* changes.touch({ _tag: "room", roomId: key.roomId });
      }
    });

    const set = Effect.fn("PinStore.set")(function* (key: PinKey, pinned: boolean) {
      const now = yield* list;
      const text = pinKeyText(key);
      const there = now.some((pin) => pinKeyText(pin) === text);
      if (there === pinned) return false;
      if (pinned) {
        if (now.length >= MAX_PINS) return yield* new Conflict({ reason: "pins-full" });
        yield* sql`
          INSERT INTO pins (key, position)
          VALUES (${text}, (SELECT COALESCE(MAX(position) + 1, 0) FROM pins))
        `.pipe(Effect.orDie);
      } else {
        yield* sql`DELETE FROM pins WHERE key = ${text}`.pipe(Effect.orDie);
      }
      yield* signal([key]);
      return true;
    });

    const replace = Effect.fn("PinStore.replace")(function* (pins: ReadonlyArray<PinKey>) {
      const before = yield* list;
      const was = new Set(before.map(pinKeyText));
      const will = new Set(pins.map(pinKeyText));
      const pinned = pins.filter((pin) => !was.has(pinKeyText(pin)));
      const unpinned = before.filter((pin) => !will.has(pinKeyText(pin)));
      const stayedBefore = before.map(pinKeyText).filter((key) => will.has(key));
      const stayedAfter = pins.map(pinKeyText).filter((key) => was.has(key));
      const moved = stayedBefore.some((key, index) => stayedAfter[index] !== key);
      if (pinned.length === 0 && unpinned.length === 0 && !moved) {
        return { pinned, unpinned, moved } satisfies PinChange;
      }
      yield* sql`DELETE FROM pins`.pipe(Effect.orDie);
      if (pins.length > 0) {
        for (const [position, pin] of pins.entries()) {
          yield* sql`INSERT INTO pins (key, position) VALUES (${pinKeyText(pin)}, ${position})`.pipe(
            Effect.orDie,
          );
        }
      }
      yield* signal([...pinned, ...unpinned]);
      return { pinned, unpinned, moved } satisfies PinChange;
    });

    return PinStore.of({ list, strip, set, replace });
  }),
);
