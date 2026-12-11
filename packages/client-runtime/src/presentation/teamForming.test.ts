// SPDX-License-Identifier: AGPL-3.0-or-later
import { type Bot, BotId, type Room, RoomId } from "@j3-bots/contracts";
import { describe, expect, it } from "vite-plus/test";
import { at } from "../../test/fixtures.ts";
import { deliveryPlace, dropOutcome, formationPhase } from "./teamForming.ts";

const hal = BotId.make("hal");
const ana = BotId.make("ana");
const bo = BotId.make("bo");
const cy = BotId.make("cy");
const di = BotId.make("di");
const ed = BotId.make("ed");
const fy = BotId.make("fy");

const active = (
  id: string,
  members: ReadonlyArray<BotId>,
  formation?: Extract<Room, { readonly status: "active" }>["formation"],
): Room => ({
  id: RoomId.make(id),
  name: id,
  status: "active",
  members,
  pinned: false,
  hidden: false,
  createdAt: at("2026-11-01T00:00:00Z"),
  work: "none",
  forceStop: false,
  answering: [],
  memberWork: [],
  ...(formation === undefined ? {} : { formation }),
});

const launch = active("launch", [hal, ana]);
const full = active("full", [hal, ana, bo, cy, di, ed]);
const archived: Room = {
  id: RoomId.make("old"),
  name: "Old",
  status: "archived",
  members: [hal, ana],
  pinned: false,
  hidden: false,
  createdAt: at("2026-11-01T00:00:00Z"),
  archivedAt: at("2026-11-02T00:00:00Z"),
};
const rooms = new Map([launch, full, archived].map((room) => [room.id, room]));
const roomOf = (roomId: RoomId) => rooms.get(roomId);

describe("dropOutcome", () => {
  it("forms a room of two bots, the one dropped on first", () => {
    expect(dropOutcome(fy, { _tag: "bot", botId: hal }, roomOf)).toEqual({
      _tag: "form",
      members: [hal, fy],
    });
  });

  it("joins a room with room for one more", () => {
    expect(dropOutcome(fy, { _tag: "room", roomId: launch.id }, roomOf)).toEqual({
      _tag: "join",
      roomId: launch.id,
    });
  });

  it("refuses a seventh bot", () => {
    expect(dropOutcome(fy, { _tag: "room", roomId: full.id }, roomOf)).toEqual({
      _tag: "full",
      roomId: full.id,
    });
  });

  it("does nothing on the bot itself, a room it is in, or a room that is not active", () => {
    expect(dropOutcome(hal, { _tag: "bot", botId: hal }, roomOf)._tag).toBe("none");
    expect(dropOutcome(ana, { _tag: "room", roomId: launch.id }, roomOf)._tag).toBe("none");
    // In a full room already: nothing, not a refusal.
    expect(dropOutcome(ed, { _tag: "room", roomId: full.id }, roomOf)._tag).toBe("none");
    expect(dropOutcome(fy, { _tag: "room", roomId: archived.id }, roomOf)._tag).toBe("none");
    expect(dropOutcome(fy, { _tag: "room", roomId: RoomId.make("gone") }, roomOf)._tag).toBe(
      "none",
    );
  });
});

describe("formationPhase", () => {
  const idle: Bot["state"] = { _tag: "idle" };
  const limited: Bot["state"] = { _tag: "blocked", failure: "usage-limit", retryAt: null };

  it("builds while a member still introduces itself, a limited one holding nobody up", () => {
    const states = new Map<BotId, Bot["state"]>([
      [hal, idle],
      [ana, limited],
    ]);
    const stateOf = (botId: BotId) => states.get(botId);
    expect(
      formationPhase(active("t", [hal, ana], { introducing: [hal, ana], naming: true }), stateOf),
    ).toBe("building");
    expect(
      formationPhase(active("t", [hal, ana], { introducing: [ana], naming: false }), stateOf),
    ).toBe("ready");
  });

  it("says nothing of a room that was not formed, or whose team is at work", () => {
    expect(formationPhase(launch, () => idle)).toBeNull();
  });
});

describe("deliveryPlace", () => {
  it("finds a room the bot forms once the roster has it, apart from one of the same bots formed before", () => {
    const before = active("before", [fy, hal]);
    const delivery = {
      bot: fy,
      outcome: { _tag: "form", members: [hal, fy] },
      known: new Set([launch.id, before.id]),
    } as const;
    expect(deliveryPlace(delivery, [launch, before])).toBeNull();
    const formed = active("formed", [hal, fy]);
    expect(deliveryPlace(delivery, [launch, before, formed])).toEqual({
      room: formed.id,
      final: true,
    });
  });

  it("goes to a room the bot joins, its place final once the room holds it", () => {
    const delivery = {
      bot: fy,
      outcome: { _tag: "join", roomId: launch.id },
      known: new Set([launch.id]),
    } as const;
    expect(deliveryPlace(delivery, [launch])).toEqual({ room: launch.id, final: false });
    const joined = active("launch", [hal, ana, fy]);
    expect(deliveryPlace(delivery, [joined])).toEqual({ room: launch.id, final: true });
    expect(deliveryPlace(delivery, [])).toBeNull();
  });
});
