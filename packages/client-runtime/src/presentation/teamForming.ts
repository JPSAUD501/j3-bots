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
