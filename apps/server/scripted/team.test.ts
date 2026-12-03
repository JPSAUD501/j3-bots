// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- the server's own database is read as it is, which only node:sqlite does here.
import * as NodeSqlite from "node:sqlite";
import { CommandId, type Room, type RoomId } from "@j3-bots/contracts";
import { assert, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { HOME_ENTRIES } from "../src/home/entries.ts";
import { botMessages, noticeOf, services, startServer, textOf } from "./harness.ts";

// Bots build a team on the operator's word, end to end
// (docs/product/experience.md, "Several bots, one goal"), on the scripted
// agent calling J3 Bots' own tools through the real `j3` bridge. The operator
// asks the primary bot for a group; in that one turn it creates four
// teammates and starts a room with them, whose kickoff wakes every member;
// they answer at once, as far as the turn slots allow.

/** The teammates the scripted `team` script creates, in order. */
const TEAM = ["Ana", "Bo", "Cy", "Di"];

const TurnRow = Schema.Struct({
  bot_id: Schema.String,
  audience_room_id: Schema.NullOr(Schema.String),
  started_at: Schema.String,
  finished_at: Schema.NullOr(Schema.String),
});
const decodeTurnRows = Schema.decodeUnknownSync(Schema.Array(TurnRow));
const decodeStatusRows = Schema.decodeUnknownSync(
  Schema.Array(Schema.Struct({ bot_id: Schema.String, status: Schema.String })),
);

it.layer(services, { excludeTestServices: true })("bots build a team", (it) => {
  it.effect(
    "creates four bots and a room on the operator's word, whose members each answer the kickoff once, with no hello",
    () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const { client, home, entriesWhen, idle } = yield* startServer("Team test");

        // The operator asks their primary bot for a group.
        const scout = yield* client["bot.create"]({
          commandId: CommandId.make("team-primary"),
          name: "Scout",
          primary: true,
        });
        const scoutChat = { _tag: "conversation", botId: scout.id } as const;
        // Its hello, a turn of the scripted agent's with no directive, greets
        // the operator through `say`, as a bot's does.
        const hello = yield* entriesWhen(scoutChat, (entries) => botMessages(entries).length > 0);
        assert.deepStrictEqual(botMessages(hello), [[scout.id, "Scripted reply."]]);
        // The ask opens a turn of its own once the hello's has ended: one the
        // operator sends while a turn runs joins it, and does not count there
        // for a new bot (`operatorSpokeIn`).
        yield* idle(scout.id);
        yield* client["message.send"]({
          commandId: CommandId.make("team-ask"),
          target: scoutChat,
          text: "Make me a support group of four bots. [[script:team count=4]]",
          attachments: [],
        });

        // In that turn it made the room, and told the operator so.
        const told = yield* entriesWhen(scoutChat, (entries) =>
          entries.some(
            (entry) =>
              entry._tag === "message" &&
              entry.author._tag === "bot" &&
              (entry.text.startsWith("I started") || entry.text.startsWith("Refused")),
          ),
        );
        const started = told.map(noticeOf).find((notice) => notice?._tag === "room-started");
        assert.deepStrictEqual(
          botMessages(told),
          [
            [scout.id, "Scripted reply."],
            [scout.id, "I started Support with the team."],
          ],
          JSON.stringify(told),
        );
        if (started?._tag !== "room-started") return assert.fail("no room-started notice");
        const roomId: RoomId = started.roomId;
        assert.strictEqual(started.botId, scout.id);

        // The members answer in the room, as many at once as the turn slots allow.
        const room = { _tag: "room", roomId } as const;
        const said = yield* entriesWhen(
          room,
          (entries) => entries.filter((entry) => textOf(entry)?.startsWith("Answer #")).length >= 4,
        );
        const roster = yield* client["roster.subscribe"](null).pipe(
          Stream.runHead,
          Effect.flatMap((found) => Effect.fromOption(found)),
        );
        if (roster._tag !== "snapshot") return assert.fail("the roster opened without a snapshot");
        const bots = new Map(
          roster.items.flatMap((item) =>
            item._tag === "bot" ? [[item.bot.profile.name, item.bot.id] as const] : [],
          ),
        );
        const team = TEAM.map((name) => {
          const id = bots.get(name);
          return id ?? assert.fail(`no bot named ${name}`);
        });
        assert.strictEqual(bots.size, 1 + TEAM.length);
        const found = roster.items.flatMap((item): ReadonlyArray<Room> =>
          item._tag === "room" ? [item.room] : [],
        );
        assert.deepStrictEqual(
          found.map(({ name, members }) => ({ name, members })),
          [{ name: "Support", members: [scout.id, ...team] }],
        );
        const [opened, kickoff, ...answers] = said;
        assert.deepStrictEqual(noticeOf(opened), started);
        assert.deepStrictEqual(
          kickoff?._tag === "message" ? [kickoff.author, kickoff.mentions] : kickoff,
          [
            { _tag: "bot", botId: scout.id },
            { _tag: "bots", ids: team },
          ],
        );
        // Each member answers once, in whatever order their turns end. An
        // answer counts the answers its member saw, so it never counts more
        // than were posted before it; members answering at once count the same.
        const answered = botMessages(answers);
        assert.sameMembers(
          answered.map(([botId]) => botId),
          team,
          JSON.stringify(said),
        );
        answered.forEach(([, text], index) => {
          const counted = Number(/^Answer #(\d+)\.$/.exec(text)?.[1] ?? 0);
          assert.isAtLeast(counted, 1, text);
          assert.isAtMost(counted, index + 1, JSON.stringify(said));
        });
        // Nothing stopped or failed the room's work.
        assert.deepStrictEqual(
          said.flatMap((entry) => (entry._tag === "notice" ? [entry.notice._tag] : [])),
          ["room-started"],
        );

        // Each made for the room opened there: its own conversation shows
        // only who made it, for which room.
        for (const botId of team) {
          const own = yield* entriesWhen({ _tag: "conversation", botId }, () => true);
          assert.deepStrictEqual(own.map(noticeOf), [
            { _tag: "made-for-room", botId: scout.id, roomId },
          ]);
        }

        // No hello ran: each one's turns were the room's, one at a time for each
        // member. Every answer wakes the other members, so those who answered before
        // the rest read the later answers in one more turn, which says nothing.
        const database = new NodeSqlite.DatabaseSync(path.join(home, HOME_ENTRIES.database), {
          readOnly: true,
        });
        const hellos = decodeStatusRows(
          database
            .prepare(
              `SELECT bot_id, status FROM wakes
               WHERE json_extract(payload_json, '$._tag') = 'first-run' AND bot_id != ?`,
            )
            .all(scout.id),
        );
        const turns = decodeTurnRows(
          database
            .prepare(
              `SELECT sessions.bot_id, audience_room_id, started_at, finished_at
               FROM turns JOIN sessions ON sessions.id = turns.session_id
               WHERE sessions.bot_id != ? ORDER BY started_at`,
            )
            .all(scout.id),
        );
        database.close();
        assert.deepStrictEqual(
          hellos.map((row) => row.status),
          team.map(() => "cancelled"),
        );
        assert.sameMembers([...new Set(turns.map((turn) => turn.bot_id))], team);
        assert.deepStrictEqual(
          turns.map((turn) => turn.audience_room_id),
          turns.map(() => roomId),
        );
        for (const botId of team) {
          const own = turns.filter((turn) => turn.bot_id === botId);
          own.forEach((turn, index) => {
            const before = own[index - 1];
            if (before === undefined) return;
            assert.isNotNull(before.finished_at);
            assert.isTrue(turn.started_at >= (before.finished_at ?? ""), JSON.stringify(own));
          });
        }
      }).pipe(Effect.scoped),
    Duration.toMillis(Duration.minutes(15)),
  );
});
