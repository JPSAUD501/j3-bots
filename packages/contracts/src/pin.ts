// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Schema from "effect/Schema";
import { BotId, NonNegativeInt, RoomId } from "./base.ts";
import { BotAppId } from "./botApp.ts";

// The Pinned strip (decision 0132): the bots, rooms and apps the operator
// keeps at hand, in an order they and their bots arrange.

/** The most the Pinned strip holds. */
export const MAX_PINS = 24;

/** Something in the Pinned strip: a bot, a room or an app. */
export const PinKey = Schema.Union([
  Schema.TaggedStruct("bot", { botId: BotId }),
  Schema.TaggedStruct("room", { roomId: RoomId }),
  Schema.TaggedStruct("app", { appId: BotAppId }),
]);
export type PinKey = typeof PinKey.Type;

/** A pin's key as one string, as pins are compared and stored. */
export function pinKeyText(key: PinKey): string {
  switch (key._tag) {
    case "bot":
      return `bot:${key.botId}`;
    case "room":
      return `room:${key.roomId}`;
    case "app":
      return `app:${key.appId}`;
  }
}

/**
 * Which state of the Pinned strip a client read: every change to the strip,
 * by anyone, gives it a new one. `pins.arrange` carries the one its order was
 * made from, and the server refuses it once the strip has changed since
 * (`Conflict("pins-stale")`), so no device or bot undoes another's change
 * unseen.
 */
export const PinsVersion = NonNegativeInt;
export type PinsVersion = typeof PinsVersion.Type;

/** The Pinned strip, first to last: each thing in it once. */
export const Pins = Schema.Array(PinKey).check(
  Schema.isMaxLength(MAX_PINS),
  Schema.makeFilter(
    (pins: ReadonlyArray<PinKey>) =>
      new Set(pins.map(pinKeyText)).size === pins.length || "a strip that names something twice",
  ),
);
export type Pins = typeof Pins.Type;
