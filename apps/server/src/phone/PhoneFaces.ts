// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type AppTarget,
  BotId,
  PHONE_FACE_SIZE,
  PhoneFaceKey,
  type RoomId,
} from "@j3-bots/contracts";
import {
  type AvatarFace,
  avatarSeed,
  colors,
  createAvatar,
  resolveAvatar,
  stillFace,
} from "@j3-bots/design-tokens";
import { renderAvatarIcon, renderRoomIcon } from "@j3-bots/design-tokens/raster";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { sha256Hex } from "../hash.ts";

/**
 * The plate a phone's face sits on: the stock light theme's muted color, as
 * the app's own shortcuts take it from the theme shown.
 */
const PLATE = colors.muted.light;

/** How many drawn faces are kept, for phones that fetch the same ones again. */
const KEPT = 64;

/** A bot's look, as its row keeps it. */
const Look = Schema.Struct({ id: BotId, shape: Schema.String, color: Schema.String });
type Look = typeof Look.Type;

/** A face as the phone gets it: its key and how to draw it. */
interface Drawing {
  readonly key: PhoneFaceKey;
  readonly draw: () => Uint8Array<ArrayBuffer>;
}

/** The key of what `parts` draw: the same parts, the same picture. */
const keyOf = (parts: ReadonlyArray<unknown>): PhoneFaceKey =>
  PhoneFaceKey.make(
    sha256Hex(new TextEncoder().encode(JSON.stringify([PLATE, PHONE_FACE_SIZE, ...parts]))).slice(
      0,
      32,
    ),
  );

/** A bot as it looks at rest, with the traits its id gives it, as Telegram's photo shows it too. */
const restingFace = (botId: BotId): AvatarFace =>
  stillFace("idle", createAvatar(avatarSeed(botId), "idle").traits);

const botDrawing = (look: Look): Drawing => {
  const avatar = resolveAvatar(look);
  const face = restingFace(look.id);
  return {
    key: keyOf(["bot", avatar.shape, avatar.color, face]),
    draw: () => renderAvatarIcon(avatar, face, PLATE, PHONE_FACE_SIZE),
  };
};

/**
 * A room as the roster shows it: its members in the picture its size gives
 * (`roomPicture`), at rest. The key holds every member's look, so it changes
 * as one joins or leaves, though past four only how many are left out shows.
 */
const roomDrawing = (members: ReadonlyArray<Look>): Drawing => {
  const avatars = members.map((member) => resolveAvatar(member));
  const face = stillFace("idle");
  return {
    key: keyOf(["room", avatars.map(({ shape, color }) => [shape, color]), face]),
    draw: () => renderRoomIcon(avatars, face, PLATE, PHONE_FACE_SIZE),
  };
};

/**
 * The faces a phone shows for its notifications and its conversations'
 * shortcuts (decision 0147), which the server draws, since a phone's link
 * runs with no JavaScript and the bot may have been made or changed while
 * the app was closed: a bot at rest, or a room's members in its picture, as
 * Android adaptive icons (`HTTP_PATHS.phoneFaces`). Each has a key that
 * changes with its look, which a `notify` names; drawn ones are kept for the
 * next phone that asks.
 */
export class PhoneFaces extends Context.Service<
  PhoneFaces,
  {
    /** The key of a bot's face now; none for a bot the server does not have. */
    readonly botKey: (botId: BotId) => Effect.Effect<Option.Option<PhoneFaceKey>>;
    /** The key of a room's face now; none for a room the server does not have. */
    readonly roomKey: (roomId: RoomId) => Effect.Effect<Option.Option<PhoneFaceKey>>;
    /** The face of a bot or room now, as a PNG, with its key; none for one the server does not have. */
    readonly draw: (
      target: AppTarget,
    ) => Effect.Effect<Option.Option<{ readonly key: PhoneFaceKey; readonly png: Uint8Array }>>;
  }
>()("@j3-bots/server/phone/PhoneFaces") {}

export const layer = Layer.effect(
  PhoneFaces,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const drawn = new Map<PhoneFaceKey, Uint8Array>();

    const botLook = SqlSchema.findOneOption({
      Request: BotId,
      Result: Look,
      execute: (id) =>
        sql`SELECT id, avatar_shape AS shape, avatar_color AS color FROM bots WHERE id = ${id}`,
    });
    const roomExists = SqlSchema.findOneOption({
      Request: Schema.String,
      Result: Schema.Struct({ id: Schema.String }),
      execute: (id) => sql`SELECT id FROM rooms WHERE id = ${id}`,
    });
    const roomMembers = SqlSchema.findAll({
      Request: Schema.String,
      Result: Look,
      execute: (id) => sql`
        SELECT b.id, b.avatar_shape AS shape, b.avatar_color AS color
        FROM room_members m JOIN bots b ON b.id = m.bot_id
        WHERE m.room_id = ${id}
        ORDER BY m.position
        LIMIT 2
      `,
    });

    const drawingOf = Effect.fn("PhoneFaces.drawingOf")(function* (target: AppTarget) {
      if (target._tag === "conversation") {
        return Option.map(yield* botLook(target.botId), botDrawing);
      }
      if (Option.isNone(yield* roomExists(target.roomId))) return Option.none<Drawing>();
      return Option.some(roomDrawing(yield* roomMembers(target.roomId)));
    }, Effect.orDie);

    const keep = (key: PhoneFaceKey, png: Uint8Array) => {
      if (drawn.size >= KEPT) {
        const oldest = drawn.keys().next();
        if (oldest.done !== true) drawn.delete(oldest.value);
      }
      drawn.set(key, png);
    };

    const botKey = Effect.fn("PhoneFaces.botKey")(function* (botId: BotId) {
      return Option.map(yield* drawingOf({ _tag: "conversation", botId }), ({ key }) => key);
    });

    const roomKey = Effect.fn("PhoneFaces.roomKey")(function* (roomId: RoomId) {
      return Option.map(yield* drawingOf({ _tag: "room", roomId }), ({ key }) => key);
    });

    const draw = Effect.fn("PhoneFaces.draw")(function* (target: AppTarget) {
      return Option.map(yield* drawingOf(target), ({ key, draw: render }) => {
        const known = drawn.get(key);
        if (known !== undefined) return { key, png: known };
        const png = render();
        keep(key, png);
        return { key, png };
      });
    });

    return PhoneFaces.of({ botKey, roomKey, draw });
  }),
);
