// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, expect, it } from "@effect/vitest";
import {
  type Author,
  type BotId,
  CommandId,
  type EntryPreview,
  type EntryTarget,
  ReactionEmoji,
  type RosterItem,
  type WorkStep,
  WorkStepId,
  type WorkTool,
} from "@j3-bots/contracts";
import { TestEngineControl } from "@j3-bots/engine-t3/testing";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { Bots } from "../bots/Bots.ts";
import { Entries, type EntryDraft } from "../entries/Entries.ts";
import { Rooms } from "../rooms/Rooms.ts";
import * as TestDomain from "../testing/domain.ts";
import {
  awaitEntry,
  createBot,
  engineSession,
  heldForTeammates,
  nextTurn,
  sendToBot,
  turnEnded,
  until,
} from "../testing/turns.ts";
import { Roster } from "./Roster.ts";

let commands = 0;
const command = () => CommandId.make(`command-${++commands}`);

const nameOf = (item: RosterItem) => (item._tag === "bot" ? item.bot.profile.name : item.room.name);

it.effect("orders pinned first, then what calls for the operator, then the latest activity", () =>
  Effect.gen(function* () {
    const bots = yield* Bots;
    const entries = yield* Entries;
    const roster = yield* Roster;
    const create = (name: string) =>
      TestClock.adjust("1 second").pipe(
        Effect.andThen(bots.create({ commandId: command(), draft: { name } })),
      );
    const say = (botId: BotId, author: "bot" | "operator") =>
      TestClock.adjust("1 second").pipe(
        Effect.andThen(
          entries.append({
            target: { _tag: "conversation", botId },
            entry: {
              _tag: "message",
              author: author === "bot" ? { _tag: "bot", botId } : { _tag: "operator" },
              text: "Hello",
              attachments: [],
              mentions: { _tag: "bots", ids: [] },
              delivery: { _tag: "delivered" },
              commandId: null,
            },
          }),
        ),
      );
    yield* create("Quiet");
    const pinned = yield* create("Pinned");
    const recent = yield* create("Recent");
    const unread = yield* create("Unread");
    const hidden = yield* create("Hidden");
    yield* bots.update({ commandId: command(), botId: pinned.id, changes: { pinned: true } });
    yield* bots.update({ commandId: command(), botId: hidden.id, changes: { hidden: true } });
    yield* say(unread.id, "bot");
    yield* say(recent.id, "operator");
    yield* say(hidden.id, "operator");

    const items = yield* roster.items;

    assert.deepStrictEqual(items.map(nameOf), ["Pinned", "Unread", "Hidden", "Recent", "Quiet"]);
    assert.deepStrictEqual(items.filter((item) => item.unread).map(nameOf), ["Unread"]);
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect(
  "previews a bot's work by the step that says what it did, not its last look at a background task",
  () =>
    Effect.gen(function* () {
      const control = yield* TestEngineControl;
      const roster = yield* Roster;
      const bot = yield* createBot("Ana");
      const session = yield* engineSession(bot.id);
      yield* sendToBot(bot.id, "Run the tests.");
      const turnId = yield* nextTurn(bot.id);
      const at = yield* DateTime.now;
      const step = (id: string, kind: WorkStep["kind"], tool: WorkTool | null, label: string) =>
        control.step({
          sessionId: session,
          turnId,
          step: {
            id: WorkStepId.make(id),
            kind,
            tool,
            label,
            status: "completed",
            startedAt: at,
            finishedAt: at,
          },
        });
      yield* step("step-1", "command", null, "pnpm test");
      yield* step("step-2", "tool", "task-status", "Checked on a background task");
      yield* control.finishTurn({ sessionId: session, turnId, outcome: { _tag: "completed" } });
      yield* turnEnded(bot.id);
      yield* until(
        awaitEntry(bot.id, "work-fold").pipe(Effect.map((fold) => fold.status._tag === "finished")),
      );

      const items = yield* roster.items;
      const item = items.find((found) => found._tag === "bot" && found.bot.id === bot.id);
      assert.strictEqual(item?.lastEntry?.kind, "work-fold");
      assert.deepStrictEqual(item?.lastEntry?.step, {
        kind: "command",
        tool: null,
        label: "pnpm test",
      });
    }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("never previews a teammate message, nor counts it unread", () =>
  Effect.gen(function* () {
    const entries = yield* Entries;
    const roster = yield* Roster;
    const ana = yield* createBot("Ana");
    const bo = yield* createBot("Bo");
    const itemOf = (botId: BotId) =>
      Effect.map(roster.items, (items) =>
        items.find((item) => item._tag === "bot" && item.bot.id === botId),
      );
    const latest = (botId: BotId) =>
      Effect.map(entries.latest({ _tag: "conversation", botId }, 1), (found) => found[0]);
    const read = yield* latest(ana.id);
    if (read !== undefined)
      yield* entries.markRead({ _tag: "conversation", botId: ana.id }, read.order);
    const before = yield* itemOf(ana.id);

    yield* heldForTeammates(bo.id, [{ to: ana.id, text: "Draft the launch post." }]);

    // Ana's conversation only got Bo's message: her row is as it was.
    assert.strictEqual((yield* latest(ana.id))?._tag, "handoff");
    const after = yield* itemOf(ana.id);
    assert.deepStrictEqual(
      [after?.lastEntry?.entryId, after?.lastActivityAt, after?.unread],
      [before?.lastEntry?.entryId, before?.lastActivityAt, false],
    );
    // Bo's ends with the message it sent; its row shows what came before it.
    assert.strictEqual((yield* latest(bo.id))?._tag, "handoff");
    const preview = (yield* itemOf(bo.id))?.lastEntry;
    assert.deepStrictEqual([preview?.kind, preview?.text], ["message", "Pass it on."]);
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("pins every row of a varied home: previews, unread marks, activity and Telegram", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const bots = yield* Bots;
    const rooms = yield* Rooms;
    const entries = yield* Entries;
    const roster = yield* Roster;
    const later = TestClock.adjust("1 second");
    const create = (name: string) =>
      later.pipe(Effect.andThen(bots.create({ commandId: command(), draft: { name } })));
    const add = (target: EntryTarget, entry: EntryDraft) =>
      later.pipe(Effect.andThen(entries.append({ target, entry })));
    const message = (author: Author, text: string): EntryDraft => ({
      _tag: "message",
      author,
      text,
      attachments: [],
      mentions: { _tag: "bots", ids: [] },
      delivery: { _tag: "delivered" },
      commandId: null,
    });
    const conversation = (botId: BotId): EntryTarget => ({ _tag: "conversation", botId });
    const operator: Author = { _tag: "operator" };
    const bot = (botId: BotId): Author => ({ _tag: "bot", botId });
    const at = (seconds: number) => DateTime.formatIso(DateTime.makeUnsafe(seconds * 1000));
    const step = (id: string, label: string, status: WorkStep["status"], tool: string | null) =>
      JSON.stringify({
        id,
        kind: tool === null ? "command" : "tool",
        tool,
        label,
        status,
        startedAt: at(1),
        finishedAt: status === "running" ? null : at(2),
      });

    yield* create("Quiet");
    const unread = yield* create("Unread");
    yield* add(conversation(unread.id), message(bot(unread.id), "The draft is ready."));
    const read = yield* create("Read");
    const seen = yield* add(conversation(read.id), message(bot(read.id), "Shipped."));
    yield* entries.markRead(conversation(read.id), seen.order);
    yield* add(conversation(read.id), message(operator, "Thanks!"));
    const reacted = yield* create("Reacted");
    const liked = yield* add(conversation(reacted.id), message(bot(reacted.id), "Lunch?"));
    yield* entries.react({
      target: conversation(reacted.id),
      entryId: liked.id,
      by: operator,
      emoji: ReactionEmoji.make("👍"),
    });
    const pinned = yield* create("Pinned");
    yield* bots.update({ commandId: command(), botId: pinned.id, changes: { pinned: true } });
    yield* add(conversation(pinned.id), message(operator, "Remind me tomorrow."));
    const hidden = yield* create("Hidden");
    yield* bots.update({ commandId: command(), botId: hidden.id, changes: { hidden: true } });
    yield* add(conversation(hidden.id), message(bot(hidden.id), "Nobody sees this."));
    const long = yield* create("Long");
    yield* add(
      conversation(long.id),
      message(bot(long.id), `${"a".repeat(199)}👍 and the rest of a long message`),
    );
    const asking = yield* create("Asking");
    yield* add(conversation(asking.id), {
      _tag: "question",
      author: bot(asking.id),
      origin: "ask",
      questions: [{ id: "q", prompt: "Ship it?", options: [], acceptsText: true, multiple: false }],
      status: { _tag: "pending" },
    });
    const teammate = yield* create("Teammate");
    yield* add(conversation(teammate.id), message(bot(teammate.id), "Before the handoff."));
    yield* add(conversation(teammate.id), {
      _tag: "handoff",
      author: { _tag: "bot", botId: asking.id },
      recipientId: teammate.id,
      direction: "received",
      text: "Pass it on.",
      urgent: false,
      state: "sent",
    });
    // Two folds: one finished on a command, then housekeeping; one still running.
    const worker = yield* create("Worker");
    const folds: Array<{ readonly bot: BotId; readonly running: boolean }> = [
      { bot: worker.id, running: false },
    ];
    const busy = yield* create("Busy");
    folds.push({ bot: busy.id, running: true });
    for (const { bot: botId, running } of folds) {
      const fold = yield* add(conversation(botId), {
        _tag: "work-fold",
        author: bot(botId),
        turnStartedAt: null,
        stepCount: 3,
        apps: [],
        work: null,
        run: null,
        status: running
          ? { _tag: "running" }
          : { _tag: "finished", finishedAt: DateTime.makeUnsafe(2000), ending: "completed" },
      });
      const steps = [
        step("s1", "pnpm install", "completed", null),
        step("s2", running ? "pnpm build" : "pnpm test", running ? "running" : "completed", null),
        step("s3", "Checked on a background task", "completed", "task-status"),
      ];
      for (const [position, json] of steps.entries()) {
        yield* sql`
          INSERT INTO work_steps (entry_id, step_id, position, step_json)
          VALUES (${fold.id}, ${`s${position + 1}`}, ${position}, ${json})
        `;
      }
    }

    // On Telegram: one bot with something unread, refused and waiting there,
    // newer than its conversation in the apps; one blocked, with nothing yet.
    const telegram = yield* create("Telegram");
    yield* add(conversation(telegram.id), message(operator, "In the app."));
    const quietTelegram = yield* create("Quiet Telegram");
    for (const [index, botId] of [telegram.id, quietTelegram.id].entries()) {
      yield* sql`INSERT INTO telegram_conversations (bot_id, created_at) VALUES (${botId}, ${at(0)})`;
      yield* sql`
        INSERT INTO telegram_bots
          (bot_id, telegram_id, username, managed, state, blocked, delivered_seq, created_at, updated_at)
        VALUES (${botId}, ${700 + index}, ${`bot_${index}_bot`}, 1,
          ${index === 0 ? "active" : "conflict"}, ${index}, 0, ${at(0)}, ${at(0)})
      `;
    }
    const onTelegram: EntryTarget = { _tag: "telegram", botId: telegram.id };
    const refused = yield* add(onTelegram, message(bot(telegram.id), "Over on Telegram."));
    const retried = yield* add(onTelegram, message(bot(telegram.id), "Again."));
    yield* add(onTelegram, {
      _tag: "question",
      author: bot(telegram.id),
      origin: "ask",
      questions: [
        { id: "q", prompt: "Which one?", options: [], acceptsText: true, multiple: false },
      ],
      status: { _tag: "pending" },
    });
    yield* add(onTelegram, message(operator, "From my phone."));
    for (const [entryId, retry] of [
      [refused.id, 0],
      [retried.id, 1],
    ] as const) {
      yield* sql`
        INSERT INTO telegram_undelivered (entry_id, bot_id, retry, failed_at)
        VALUES (${entryId}, ${telegram.id}, ${retry}, ${at(5)})
      `;
    }

    const launch = yield* later.pipe(
      Effect.andThen(
        rooms.create({ commandId: command(), name: "Launch", members: [unread.id, read.id] }),
      ),
    );
    yield* add({ _tag: "room", roomId: launch.id }, message(bot(unread.id), "Who takes QA?"));
    const retro = yield* later.pipe(
      Effect.andThen(
        rooms.create({ commandId: command(), name: "Retro", members: [read.id, long.id] }),
      ),
    );
    const said = yield* add(
      { _tag: "room", roomId: retro.id },
      message(bot(read.id), "Went well."),
    );
    yield* entries.markRead({ _tag: "room", roomId: retro.id }, said.order);
    yield* later.pipe(
      Effect.andThen(
        rooms.create({ commandId: command(), name: "Empty", members: [long.id, asking.id] }),
      ),
    );
    const archived = yield* later.pipe(
      Effect.andThen(
        rooms.create({ commandId: command(), name: "Archived", members: [unread.id, long.id] }),
      ),
    );
    yield* add({ _tag: "room", roomId: archived.id }, message(bot(long.id), "Closing up."));
    yield* rooms.update({ commandId: command(), roomId: archived.id, changes: { archived: true } });

    const items = yield* roster.items;
    const names = new Map(
      items.flatMap((item) => (item._tag === "bot" ? [[item.bot.id, item.bot.profile.name]] : [])),
    );
    const authorOf = (author: Author) =>
      author._tag === "bot" ? (names.get(author.botId) ?? "?") : author._tag;
    const preview = (entry: EntryPreview | null) =>
      entry === null
        ? null
        : [
            entry.kind,
            entry.order,
            authorOf(entry.author),
            entry.text.length > 40
              ? `${entry.text.length} long, …${entry.text.slice(-8)}`
              : entry.text,
            entry.step?.label ?? null,
            entry.ending,
            entry.notice?._tag ?? null,
            entry.recipientId === null ? null : names.get(entry.recipientId),
            DateTime.formatIso(entry.createdAt),
          ].join(" | ");
    const activity = (at: DateTime.Utc | null) => (at === null ? null : DateTime.formatIso(at));
    const shown = items.map((item) => ({
      row: `${item._tag}: ${nameOf(item)}`,
      unread: item.unread,
      lastActivityAt: activity(item.lastActivityAt),
      lastEntry: preview(item.lastEntry),
      ...(item._tag === "bot" && item.telegram !== undefined
        ? {
            telegram: {
              ...item.telegram,
              undelivered: item.telegram.undelivered.map((id) =>
                id === refused.id ? "refused" : id,
              ),
              lastEntry: preview(item.telegram.lastEntry),
              lastActivityAt: activity(item.telegram.lastActivityAt),
            },
          }
        : {}),
    }));
    expect(shown).toMatchInlineSnapshot(`
      [
        {
          "lastActivityAt": "1970-01-01T00:00:10.000Z",
          "lastEntry": "message | 0 | operator | Remind me tomorrow. |  |  |  |  | 1970-01-01T00:00:10.000Z",
          "row": "bot: Pinned",
          "unread": false,
        },
        {
          "lastActivityAt": "1970-01-01T00:00:37.000Z",
          "lastEntry": "message | 0 | Long | Closing up. |  |  |  |  | 1970-01-01T00:00:37.000Z",
          "row": "room: Archived",
          "unread": true,
        },
        {
          "lastActivityAt": "1970-01-01T00:00:32.000Z",
          "lastEntry": "message | 0 | Unread | Who takes QA? |  |  |  |  | 1970-01-01T00:00:32.000Z",
          "row": "room: Launch",
          "unread": true,
        },
        {
          "lastActivityAt": "1970-01-01T00:00:23.000Z",
          "lastEntry": "work-fold | 0 | Busy |  | pnpm build |  |  |  | 1970-01-01T00:00:23.000Z",
          "row": "bot: Busy",
          "unread": true,
        },
        {
          "lastActivityAt": "1970-01-01T00:00:22.000Z",
          "lastEntry": "work-fold | 0 | Worker |  | pnpm test | completed |  |  | 1970-01-01T00:00:22.000Z",
          "row": "bot: Worker",
          "unread": true,
        },
        {
          "lastActivityAt": "1970-01-01T00:00:18.000Z",
          "lastEntry": "message | 0 | Teammate | Before the handoff. |  |  |  |  | 1970-01-01T00:00:18.000Z",
          "row": "bot: Teammate",
          "unread": true,
        },
        {
          "lastActivityAt": "1970-01-01T00:00:16.000Z",
          "lastEntry": "question | 0 | Asking | Ship it? |  |  |  |  | 1970-01-01T00:00:16.000Z",
          "row": "bot: Asking",
          "unread": true,
        },
        {
          "lastActivityAt": "1970-01-01T00:00:14.000Z",
          "lastEntry": "message | 0 | Long | 199 long, …aaaaaaaa |  |  |  |  | 1970-01-01T00:00:14.000Z",
          "row": "bot: Long",
          "unread": true,
        },
        {
          "lastActivityAt": "1970-01-01T00:00:12.000Z",
          "lastEntry": "message | 0 | Hidden | Nobody sees this. |  |  |  |  | 1970-01-01T00:00:12.000Z",
          "row": "bot: Hidden",
          "unread": true,
        },
        {
          "lastActivityAt": "1970-01-01T00:00:08.000Z",
          "lastEntry": "message | 0 | Reacted | Lunch? |  |  |  |  | 1970-01-01T00:00:08.000Z",
          "row": "bot: Reacted",
          "unread": true,
        },
        {
          "lastActivityAt": "1970-01-01T00:00:03.000Z",
          "lastEntry": "message | 0 | Unread | The draft is ready. |  |  |  |  | 1970-01-01T00:00:03.000Z",
          "row": "bot: Unread",
          "unread": true,
        },
        {
          "lastActivityAt": "1970-01-01T00:00:34.000Z",
          "lastEntry": "message | 0 | Read | Went well. |  |  |  |  | 1970-01-01T00:00:34.000Z",
          "row": "room: Retro",
          "unread": false,
        },
        {
          "lastActivityAt": "1970-01-01T00:00:30.000Z",
          "lastEntry": "message | 0 | operator | In the app. |  |  |  |  | 1970-01-01T00:00:25.000Z",
          "row": "bot: Telegram",
          "telegram": {
            "blocked": false,
            "lastActivityAt": "1970-01-01T00:00:30.000Z",
            "lastEntry": "message | 3 | operator | From my phone. |  |  |  |  | 1970-01-01T00:00:30.000Z",
            "live": false,
            "state": "active",
            "undelivered": [
              "refused",
            ],
            "unread": true,
            "username": "bot_0_bot",
            "waiting": true,
          },
          "unread": false,
        },
        {
          "lastActivityAt": "1970-01-01T00:00:06.000Z",
          "lastEntry": "message | 1 | operator | Thanks! |  |  |  |  | 1970-01-01T00:00:06.000Z",
          "row": "bot: Read",
          "unread": false,
        },
        {
          "lastActivityAt": null,
          "lastEntry": null,
          "row": "bot: Quiet",
          "unread": false,
        },
        {
          "lastActivityAt": null,
          "lastEntry": null,
          "row": "bot: Quiet Telegram",
          "telegram": {
            "blocked": true,
            "lastActivityAt": null,
            "lastEntry": null,
            "live": false,
            "state": "conflict",
            "undelivered": [],
            "unread": false,
            "username": "bot_1_bot",
            "waiting": false,
          },
          "unread": false,
        },
        {
          "lastActivityAt": null,
          "lastEntry": null,
          "row": "room: Empty",
          "unread": false,
        },
      ]
    `);
  }).pipe(Effect.provide(TestDomain.layer)),
);
