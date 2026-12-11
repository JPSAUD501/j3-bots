// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type Bot,
  type BotId,
  MAX_ROOM_MEMBERS,
  type Room,
  type RoomId,
  type RosterItemKey,
} from "@j3-bots/contracts";
import { listFormat } from "./intl.ts";

/**
 * What dropping a held bot on a roster row does (decision 0188):
 *
 * - `form`: on another bot, a room of the two is born, the bot dropped on
 *   first and the held bot after it;
 * - `join`: on a room it is not in, with room for one more, it joins;
 * - `full`: on a room already holding `MAX_ROOM_MEMBERS` bots, which refuses;
 * - `none`: on itself, on a room it is already in, on an archived or unknown
 *   room: nothing happens, and the row does not light up.
 */
export type DropOutcome =
  | { readonly _tag: "form"; readonly members: readonly [BotId, BotId] }
  | { readonly _tag: "join"; readonly roomId: RoomId }
  | { readonly _tag: "full"; readonly roomId: RoomId }
  | { readonly _tag: "none" };

const NONE: DropOutcome = { _tag: "none" };

export function dropOutcome(
  held: BotId,
  target: RosterItemKey,
  roomOf: (roomId: RoomId) => Room | undefined,
): DropOutcome {
  if (target._tag === "bot") {
    return target.botId === held ? NONE : { _tag: "form", members: [target.botId, held] };
  }
  const room = roomOf(target.roomId);
  if (room === undefined || room.status !== "active" || room.members.includes(held)) return NONE;
  return room.members.length >= MAX_ROOM_MEMBERS
    ? { _tag: "full", roomId: room.id }
    : { _tag: "join", roomId: room.id };
}

/**
 * A bot let go on a row (`DropOutcome`), on its way into a room: one it
 * forms, which the roster shows once the server has made it, or one it
 * joins. `known` are the rooms the roster had as it was let go, so a room it
 * forms is told apart from one of the same bots formed before.
 */
export interface Delivery {
  readonly bot: BotId;
  readonly outcome: Extract<DropOutcome, { readonly _tag: "form" | "join" }>;
  readonly known: ReadonlySet<RoomId>;
}

/**
 * Where a delivered bot is going in the roster now: the room, and whether
 * its place there is `final`, the room holding it. Null while a room it forms
 * is not in the roster yet, or once a room it joins is gone.
 */
export interface DeliveryPlace {
  readonly room: RoomId;
  readonly final: boolean;
}

export function deliveryPlace(
  delivery: Delivery,
  rooms: ReadonlyArray<Room>,
): DeliveryPlace | null {
  const { outcome } = delivery;
  if (outcome._tag === "join") {
    const room = rooms.find((each) => each.id === outcome.roomId);
    return room === undefined
      ? null
      : { room: room.id, final: room.members.includes(delivery.bot) };
  }
  const formed = rooms.find(
    (room) =>
      !delivery.known.has(room.id) &&
      room.status === "active" &&
      room.members.length === outcome.members.length &&
      outcome.members.every((member) => room.members.includes(member)),
  );
  return formed === undefined ? null : { room: formed.id, final: true };
}

/** The faces a delivered bot's room keeps hidden until they land there: both of a room it forms, its own in one it joins. */
export const deliveredFaces = (delivery: Delivery): ReadonlyArray<BotId> =>
  delivery.outcome._tag === "form" ? delivery.outcome.members : [delivery.bot];

/**
 * Where a room the operator formed is in building its team: `building` while
 * a member still introduces itself, `ready` once every member did, or can't
 * now (one at a usage limit or failed holds nobody up). Null for a room that
 * was not formed so, or whose team is at work: the operator wrote there.
 */
export type FormationPhase = "building" | "ready";

export function formationPhase(
  room: Room,
  stateOf: (botId: BotId) => Bot["state"] | undefined,
): FormationPhase | null {
  if (room.status !== "active" || room.formation === undefined) return null;
  const holding = room.formation.introducing.some((botId) => {
    const state = stateOf(botId);
    return state !== undefined && state._tag !== "blocked";
  });
  return holding ? "building" : "ready";
}

/**
 * What a formed room is called until its members name it: their names, as
 * one list in the operator's language ("Vinícius e Robercleydson").
 */
export const standInName = (names: ReadonlyArray<string>, locale: string): string =>
  listFormat(locale, { type: "conjunction" }).format(names);
