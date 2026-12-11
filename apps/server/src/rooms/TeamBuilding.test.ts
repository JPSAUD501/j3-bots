// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import { type Room, type RoomId, ROOM_UNDO_SECONDS } from "@j3-bots/contracts";
import type { TurnId } from "@j3-bots/engine-t3";
import { TestEngineControl } from "@j3-bots/engine-t3/testing";
import { ROOM_INTRODUCTION_LINES, ROOM_NAMING_LINE } from "@j3-bots/prompts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import * as TestDomain from "../testing/domain.ts";
import {
  finish,
  lastEnvelope,
  type Member,
  member,
  nobody,
  noticesIn,
  operatorWrites,
  roomWakesOf,
  roomWith,
  say,
  settle,
} from "../testing/rooms.ts";
import { command, nextTurn } from "../testing/turns.ts";
import type { ToolCallResponse } from "../tools/protocol.ts";
import { BotTools } from "../tools/BotTools.ts";
import { Introductions } from "./Introductions.ts";
import { Rooms } from "./Rooms.ts";

// Forming a team with a gesture (decision 0188, `docs/architecture/server.md`,
// Rooms): a room the operator forms, or a bot they put in one, waits out Undo;
// then each new member is woken there to say what it brings, and the members
// of a formed room name it, the first name standing.

let calls = 0;

const nameRoom = (one: Member, turnId: TurnId, roomId: RoomId, name: string) =>
  Effect.gen(function* () {
    const input = { room: roomId, name };
    yield* (yield* TestEngineControl).toolCall({
      sessionId: one.session,
      turnId,
      tool: "name_room",
      input,
      recorded: "now",
    });
    return yield* (yield* BotTools).call({
      requestId: `team-call-${++calls}`,
      sessionId: one.session,
      tool: "name_room",
      arguments: input,
    });
  });

const resultOf = (response: ToolCallResponse) =>
  response._tag === "result"
    ? response.value
    : assert.fail(`expected a result, got ${JSON.stringify(response)}`);

const refusalOf = (response: ToolCallResponse) =>
  response._tag === "refused"
    ? response.message
    : assert.fail(`expected a refusal, got ${JSON.stringify(response)}`);

const decodeNamed = Schema.decodeUnknownSync(Schema.Struct({ name: Schema.String }));

/** Undo passes, and the introductions it held back are woken. */
const undoPassed = (members: ReadonlyArray<Member>) =>
  Effect.gen(function* () {
    yield* TestClock.adjust(Duration.seconds(ROOM_UNDO_SECONDS));
    yield* (yield* Introductions).wakeDue;
    yield* settle(members);
  });

const roomOf = (roomId: RoomId) =>
  Effect.gen(function* () {
    return Option.getOrThrow(yield* (yield* Rooms).find(roomId));
  });

/** How far an active room's team building has come. */
const formationOf = (room: Room) =>
  room.status === "active" ? room.formation : assert.fail(`room ${room.id} is ${room.status}`);

it.effect("has the members of a formed room say what they bring, and name it once", () =>
  Effect.gen(function* () {
    const [scout, pip] = [yield* member("Scout"), yield* member("Pip")];
    const team = [scout, pip];
    const formed = yield* (yield* Rooms).form({
      commandId: command(),
      name: "Scout and Pip",
      members: [scout.bot.id, pip.bot.id],
    });
    assert.deepStrictEqual(formationOf(formed), {
      introducing: [scout.bot.id, pip.bot.id],
      naming: true,
    });

    // Nobody is woken while the operator can still take it back.
    yield* (yield* Introductions).wakeDue;
    yield* settle(team);
    assert.strictEqual(yield* roomWakesOf(scout.bot.id, formed.id), 0);

    yield* undoPassed(team);
    const [scoutTurn, pipTurn] = [yield* nextTurn(scout.bot.id), yield* nextTurn(pip.bot.id)];
    for (const one of team) {
      const envelope = yield* lastEnvelope(one);
      assert.include(envelope, ROOM_INTRODUCTION_LINES.formed);
      assert.include(envelope, ROOM_NAMING_LINE);
    }

    // The first name stands; the second member is told which.
    const named = decodeNamed(
      resultOf(yield* nameRoom(scout, scoutTurn, formed.id, "Launch crew")),
    );
    assert.strictEqual(named.name, "Launch crew");
    assert.include(refusalOf(yield* nameRoom(pip, pipTurn, formed.id, "Rocket")), "Launch crew");
    assert.strictEqual((yield* roomOf(formed.id)).name, "Launch crew");
    assert.deepInclude(yield* noticesIn(formed.id), {
      _tag: "room-named",
      botId: scout.bot.id,
      name: "Launch crew",
    });

    // What a member brings is said to the room, and wakes nobody else.
    assert.strictEqual(
      (yield* say(scout, scoutTurn, { text: "I bring the market research." }))._tag,
      "result",
    );
    yield* finish(scout, scoutTurn, team);
    assert.strictEqual(yield* roomWakesOf(pip.bot.id, formed.id), 1);
    assert.deepStrictEqual(formationOf(yield* roomOf(formed.id)), {
      introducing: [pip.bot.id],
      naming: false,
    });

    yield* finish(pip, pipTurn, team);
    assert.deepStrictEqual(formationOf(yield* roomOf(formed.id)), {
      introducing: [],
      naming: false,
    });

    // Once the operator writes, the team is at work.
    yield* operatorWrites(formed.id, team, "Plan the launch.", nobody);
    assert.isUndefined(formationOf(yield* roomOf(formed.id)));
    yield* finish(scout, yield* nextTurn(scout.bot.id, scoutTurn), team);
    yield* finish(pip, yield* nextTurn(pip.bot.id, pipTurn), team);
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("wakes nobody for a formed room deleted before Undo passed", () =>
  Effect.gen(function* () {
    const [scout, pip] = [yield* member("Scout"), yield* member("Pip")];
    const rooms = yield* Rooms;
    const formed = yield* rooms.form({
      commandId: command(),
      name: "Scout and Pip",
      members: [scout.bot.id, pip.bot.id],
    });
    yield* rooms.remove({ commandId: command(), roomId: formed.id });
    yield* undoPassed([scout, pip]);

    assert.strictEqual(yield* roomWakesOf(scout.bot.id, formed.id), 0);
    assert.strictEqual(yield* roomWakesOf(pip.bot.id, formed.id), 0);
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("has a bot that joins say in the room what it brings, its arrival shown", () =>
  Effect.gen(function* () {
    const [scout, pip, lia] = [yield* member("Scout"), yield* member("Pip"), yield* member("Lia")];
    const team = [scout, pip, lia];
    const room = yield* roomWith(scout, [pip]);
    const joined = yield* (yield* Rooms).join({
      commandId: command(),
      roomId: room.id,
      botId: lia.bot.id,
    });
    assert.deepStrictEqual(joined.members, [scout.bot.id, pip.bot.id, lia.bot.id]);
    // A room the operator made is not one its members name.
    assert.isUndefined(formationOf(joined));

    yield* undoPassed(team);
    const turnId = yield* nextTurn(lia.bot.id);
    const envelope = yield* lastEnvelope(lia);
    assert.include(envelope, ROOM_INTRODUCTION_LINES.joined);
    assert.notInclude(envelope, ROOM_NAMING_LINE);
    assert.deepInclude(yield* noticesIn(room.id), { _tag: "member-joined", botId: lia.bot.id });

    yield* say(lia, turnId, { text: "I bring the design eye." });
    yield* finish(lia, turnId, team);
    assert.strictEqual(yield* roomWakesOf(scout.bot.id, room.id), 0);
    assert.strictEqual(yield* roomWakesOf(pip.bot.id, room.id), 0);
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("takes a join back while Undo lasts, and refuses once the bot was woken", () =>
  Effect.gen(function* () {
    const [scout, pip, lia] = [yield* member("Scout"), yield* member("Pip"), yield* member("Lia")];
    const team = [scout, pip, lia];
    const rooms = yield* Rooms;
    const room = yield* roomWith(scout, [pip]);

    yield* rooms.join({ commandId: command(), roomId: room.id, botId: lia.bot.id });
    const undone = yield* rooms.undoJoin({
      commandId: command(),
      roomId: room.id,
      botId: lia.bot.id,
    });
    assert.deepStrictEqual(undone.members, [scout.bot.id, pip.bot.id]);
    yield* undoPassed(team);
    assert.strictEqual(yield* roomWakesOf(lia.bot.id, room.id), 0);
    assert.notDeepInclude(yield* noticesIn(room.id), { _tag: "member-joined", botId: lia.bot.id });

    yield* rooms.join({ commandId: command(), roomId: room.id, botId: lia.bot.id });
    yield* undoPassed(team);
    const turnId = yield* nextTurn(lia.bot.id);
    const late = yield* Effect.flip(
      rooms.undoJoin({ commandId: command(), roomId: room.id, botId: lia.bot.id }),
    );
    assert.strictEqual(late._tag === "Conflict" ? late.reason : late._tag, "undo-passed");
    yield* finish(lia, turnId, team);
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("refuses a join to a room the bot is in, or one already full", () =>
  Effect.gen(function* () {
    const [scout, pip] = [yield* member("Scout"), yield* member("Pip")];
    const rooms = yield* Rooms;
    const room = yield* roomWith(scout, [pip]);
    const again = yield* Effect.flip(
      rooms.join({ commandId: command(), roomId: room.id, botId: pip.bot.id }),
    );
    assert.strictEqual(again._tag === "Invalid" ? again.reason : again._tag, "room-members");

    const four = [
      yield* member("Ana"),
      yield* member("Bia"),
      yield* member("Cris"),
      yield* member("Duda"),
    ];
    const full = yield* roomWith(scout, [pip, ...four]);
    const seventh = yield* member("Eli");
    const refused = yield* Effect.flip(
      rooms.join({ commandId: command(), roomId: full.id, botId: seventh.bot.id }),
    );
    assert.strictEqual(refused._tag === "Invalid" ? refused.reason : refused._tag, "room-members");
  }).pipe(Effect.provide(TestDomain.layer)),
);
