// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, expect, it } from "@effect/vitest";
import {
  type Author,
  type BotId,
  CommandId,
  type EntryPreview,
  type EntryTarget,
  type PinKey,
  type PinsVersion,
  ReactionEmoji,
  type RosterItem,
  type RosterItemKey,
  RosterVersion,
  type Section,
  WorkStepId,
} from "@j3-bots/contracts";
import type { TurnId } from "@j3-bots/engine-t3";
import { TestEngineControl } from "@j3-bots/engine-t3/testing";
import { isDeepStrictEqual } from "node:util";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { Bots } from "../bots/Bots.ts";
import { Entries, type EntryDraft } from "../entries/Entries.ts";
import { Rooms } from "../rooms/Rooms.ts";
import { Sections } from "../sections/Sections.ts";
import * as TestDomain from "../testing/domain.ts";
import { member, operatorWrites, roomWith, to } from "../testing/rooms.ts";
import {
  createBot,
  finishRunning,
  heldForTeammates,
  nextTurn,
  sendToBot,
  turnEnded,
  until,
} from "../testing/turns.ts";
import { Roster, type RosterFrame } from "./Roster.ts";

let commands = 0;
const command = () => CommandId.make(`command-${++commands}`);

const nameOf = (item: RosterItem) => (item._tag === "bot" ? item.bot.profile.name : item.room.name);

it.effect("orders pinned first, then by the last message, a new bot by when it was made", () =>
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
    yield* create("New");

    const items = yield* roster.items;

    assert.deepStrictEqual(items.map(nameOf), [
      "Pinned",
      "New",
      "Hidden",
      "Recent",
      "Unread",
      "Quiet",
    ]);
    assert.deepStrictEqual(items.filter((item) => item.unread).map(nameOf), ["Unread"]);
  }).pipe(Effect.provide(TestDomain.layer)),
);

/** The bots, rooms left out, in the roster's order. */
const botRows = Effect.gen(function* () {
  const items = yield* (yield* Roster).items;
  return items.flatMap((item) => (item._tag === "bot" ? [item] : []));
});

it.effect("keeps a bot at work in its place, in a room or alone, until it says something", () =>
  Effect.gen(function* () {
    const control = yield* TestEngineControl;
    const entries = yield* Entries;
    const [ana, bo] = [yield* member("Ana"), yield* member("Bo")];
    const room = yield* roomWith(ana, [bo]);
    const later = TestClock.adjust("1 second");
    const works = (turnId: TurnId) =>
      Effect.gen(function* () {
        const at = yield* DateTime.now;
        yield* control.step({
          sessionId: ana.session,
          turnId,
          step: {
            id: WorkStepId.make(`step-${turnId}`),
            kind: "command",
            tool: null,
            label: "pnpm test",
            status: "completed",
            startedAt: at,
            finishedAt: at,
          },
        });
      });
    const foldsAre = (count: number) =>
      until(
        entries
          .ofKind({ _tag: "conversation", botId: ana.bot.id }, "work-fold")
          .pipe(Effect.map((folds) => folds.length === count)),
      );
    const rows = Effect.map(botRows, (items) =>
      items.map((item) => [nameOf(item), item.lastEntry?.text, item.unread]),
    );
    yield* later;
    yield* sendToBot(ana.bot.id, "Run the tests.");
    const alone = yield* nextTurn(ana.bot.id);
    yield* later;
    yield* sendToBot(bo.bot.id, "Good morning.");
    const working = [
      ["Bo", "Good morning.", false],
      ["Ana", "Run the tests.", false],
    ];

    yield* later;
    yield* works(alone);
    yield* foldsAre(1);
    assert.deepStrictEqual(yield* rows, working);

    yield* finishRunning(ana.bot.id);
    yield* turnEnded(ana.bot.id);
    const answered = [
      ["Ana", "Done.", true],
      ["Bo", "Good morning.", false],
    ];
    assert.deepStrictEqual(yield* rows, answered);

    // Bo is written to last; then Ana works in the room, whose work her own conversation shows.
    yield* later;
    yield* sendToBot(bo.bot.id, "Any news?");
    yield* later;
    yield* operatorWrites(room.id, [ana, bo], "Check the build.", to(ana));
    yield* works(yield* nextTurn(ana.bot.id));
    yield* foldsAre(2);
    assert.deepStrictEqual(yield* rows, [
      ["Bo", "Any news?", false],
      ["Ana", "Done.", true],
    ]);
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("shows a failure as unread where its row stands, and a time on the screen as read", () =>
  Effect.gen(function* () {
    const entries = yield* Entries;
    const [ana, bo] = [yield* createBot("Ana"), yield* createBot("Bo")];
    const conversation = { _tag: "conversation", botId: ana.id } as const;
    const later = TestClock.adjust("1 second");
    yield* later;
    yield* sendToBot(ana.id, "Look into the outage.");
    yield* later;
    yield* sendToBot(bo.id, "Good morning.");
    yield* later;
    yield* entries.append({
      target: conversation,
      entry: {
        _tag: "notice",
        author: { _tag: "system" },
        notice: { _tag: "turn-failed", failure: "provider-error" },
        retryable: true,
      },
    });
    yield* entries.append({
      target: conversation,
      entry: {
        _tag: "work-fold",
        author: { _tag: "bot", botId: ana.id },
        turnStartedAt: null,
        stepCount: 0,
        apps: [],
        work: null,
        status: { _tag: "running" },
      },
    });

    const items = yield* botRows;
    assert.deepStrictEqual(
      items.map((item) => [nameOf(item), item.lastEntry?.kind, item.unread]),
      [
        ["Bo", "message", false],
        ["Ana", "notice", true],
      ],
    );
    const order = items[1]?.lastEntry?.order;
    if (order == null) return assert.fail("Ana's row previews nothing");
    yield* entries.markRead(conversation, order);
    assert.isFalse((yield* botRows)[1]?.unread);

    yield* later;
    yield* entries.append({
      target: conversation,
      entry: {
        _tag: "screen-run",
        author: { _tag: "bot", botId: ana.id },
        startedAt: yield* DateTime.now,
        status: { _tag: "live" },
      },
    });
    const [first] = yield* botRows;
    assert.deepStrictEqual([first?.lastEntry?.kind, first?.unread], ["screen-run", false]);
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
    // One whose work ended after its message, and one at work that has said nothing yet.
    const worker = yield* create("Worker");
    yield* add(conversation(worker.id), message(bot(worker.id), "The tests pass."));
    const busy = yield* create("Busy");
    for (const [botId, status] of [
      [worker.id, { _tag: "finished", finishedAt: DateTime.makeUnsafe(2000), ending: "completed" }],
      [busy.id, { _tag: "running" }],
    ] as const) {
      yield* add(conversation(botId), {
        _tag: "work-fold",
        author: bot(botId),
        turnStartedAt: null,
        stepCount: 3,
        apps: [],
        work: null,
        status,
      });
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
          "lastEntry": "message | 0 | operator | Remind me tomorrow. |  |  | 1970-01-01T00:00:10.000Z",
          "row": "bot: Pinned",
          "unread": false,
        },
        {
          "lastActivityAt": "1970-01-01T00:00:38.000Z",
          "lastEntry": "message | 0 | Long | Closing up. |  |  | 1970-01-01T00:00:38.000Z",
          "row": "room: Archived",
          "unread": true,
        },
        {
          "lastActivityAt": null,
          "lastEntry": null,
          "row": "room: Empty",
          "unread": false,
        },
        {
          "lastActivityAt": "1970-01-01T00:00:35.000Z",
          "lastEntry": "message | 0 | Read | Went well. |  |  | 1970-01-01T00:00:35.000Z",
          "row": "room: Retro",
          "unread": false,
        },
        {
          "lastActivityAt": "1970-01-01T00:00:33.000Z",
          "lastEntry": "message | 0 | Unread | Who takes QA? |  |  | 1970-01-01T00:00:33.000Z",
          "row": "room: Launch",
          "unread": true,
        },
        {
          "lastActivityAt": "1970-01-01T00:00:31.000Z",
          "lastEntry": "message | 0 | operator | In the app. |  |  | 1970-01-01T00:00:26.000Z",
          "row": "bot: Telegram",
          "telegram": {
            "blocked": false,
            "lastActivityAt": "1970-01-01T00:00:31.000Z",
            "lastEntry": "message | 3 | operator | From my phone. |  |  | 1970-01-01T00:00:31.000Z",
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
          "row": "bot: Busy",
          "unread": false,
        },
        {
          "lastActivityAt": "1970-01-01T00:00:21.000Z",
          "lastEntry": "message | 0 | Worker | The tests pass. |  |  | 1970-01-01T00:00:21.000Z",
          "row": "bot: Worker",
          "unread": true,
        },
        {
          "lastActivityAt": "1970-01-01T00:00:18.000Z",
          "lastEntry": "message | 0 | Teammate | Before the handoff. |  |  | 1970-01-01T00:00:18.000Z",
          "row": "bot: Teammate",
          "unread": true,
        },
        {
          "lastActivityAt": "1970-01-01T00:00:16.000Z",
          "lastEntry": "question | 0 | Asking | Ship it? |  |  | 1970-01-01T00:00:16.000Z",
          "row": "bot: Asking",
          "unread": true,
        },
        {
          "lastActivityAt": "1970-01-01T00:00:14.000Z",
          "lastEntry": "message | 0 | Long | 199 long, …aaaaaaaa |  |  | 1970-01-01T00:00:14.000Z",
          "row": "bot: Long",
          "unread": true,
        },
        {
          "lastActivityAt": "1970-01-01T00:00:12.000Z",
          "lastEntry": "message | 0 | Hidden | Nobody sees this. |  |  | 1970-01-01T00:00:12.000Z",
          "row": "bot: Hidden",
          "unread": true,
        },
        {
          "lastActivityAt": "1970-01-01T00:00:08.000Z",
          "lastEntry": "message | 0 | Reacted | Lunch? |  |  | 1970-01-01T00:00:08.000Z",
          "row": "bot: Reacted",
          "unread": true,
        },
        {
          "lastActivityAt": "1970-01-01T00:00:06.000Z",
          "lastEntry": "message | 1 | operator | Thanks! |  |  | 1970-01-01T00:00:06.000Z",
          "row": "bot: Read",
          "unread": false,
        },
        {
          "lastActivityAt": "1970-01-01T00:00:03.000Z",
          "lastEntry": "message | 0 | Unread | The draft is ready. |  |  | 1970-01-01T00:00:03.000Z",
          "row": "bot: Unread",
          "unread": true,
        },
        {
          "lastActivityAt": null,
          "lastEntry": null,
          "row": "bot: Quiet",
          "unread": false,
        },
      ]
    `);
  }).pipe(Effect.provide(TestDomain.layer)),
);

/** The roster as a client holds it, at the version of the last frame it applied. */
interface Held {
  readonly items: ReadonlyMap<string, RosterItem>;
  readonly sections: ReadonlyArray<Section>;
  readonly pins: ReadonlyArray<PinKey>;
  readonly pinsVersion: PinsVersion;
  readonly version: RosterVersion;
}

const keyOf = (item: RosterItem | RosterItemKey) =>
  item._tag === "bot"
    ? `bot:${"bot" in item ? item.bot.id : item.botId}`
    : `room:${"room" in item ? item.room.id : item.roomId}`;

/** What a client holds once it applies `frame` to `held`, as a client does. */
const applied = (held: Held | null, frame: RosterFrame): Held => {
  if (frame._tag === "snapshot") {
    const { items, sections, pins, pinsVersion, version } = frame;
    return {
      items: new Map(items.map((item) => [keyOf(item), item])),
      sections,
      pins,
      pinsVersion,
      version,
    };
  }
  if (held === null) return assert.fail(`A roster started with ${frame._tag}`);
  const items = new Map(held.items);
  for (const key of frame.remove) items.delete(keyOf(key));
  for (const item of frame.upsert) items.set(keyOf(item), item);
  return {
    items,
    sections: frame.sections ?? held.sections,
    pins: frame.pins ?? held.pins,
    pinsVersion: frame.pinsVersion ?? held.pinsVersion,
    version: frame.version,
  };
};

/** What a client shows of what it holds: everything but the version. */
const shown = (held: Held) => ({
  items: [...held.items.entries()]
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([, item]) => item),
  sections: held.sections,
  pins: held.pins,
  pinsVersion: held.pinsVersion,
});

/** The first frame of a subscription from `after`. */
const firstFrom = (after: RosterVersion | null) =>
  Effect.gen(function* () {
    const first = yield* (yield* Roster).subscribe(after).pipe(Stream.runHead);
    return Option.getOrThrow(first);
  });

/** A client that follows the roster live, holding it at each version it is sent. */
const followRoster = Effect.gen(function* () {
  const seen = yield* Ref.make<ReadonlyArray<Held>>([]);
  yield* (yield* Roster).subscribe(null).pipe(
    Stream.runForEach((frame) =>
      Ref.update(seen, (held) => [...held, applied(held.at(-1) ?? null, frame)]),
    ),
    Effect.forkChild({ startImmediately: true }),
  );
  yield* until(Effect.map(Ref.get(seen), (held) => held.length > 0));
  return seen;
});

/**
 * Once the client `seen` follows holds what a snapshot shows, resumes from
 * each version it held, and finds what it applies the same. How many
 * versions it held.
 */
const everyVersionResumes = (seen: Ref.Ref<ReadonlyArray<Held>>) =>
  Effect.gen(function* () {
    const now = Effect.map(firstFrom(null), (frame) => shown(applied(null, frame)));
    yield* until(
      Effect.gen(function* () {
        const latest = (yield* Ref.get(seen)).at(-1);
        return latest !== undefined && isDeepStrictEqual(shown(latest), yield* now);
      }),
    );
    const held = yield* Ref.get(seen);
    const current = yield* now;
    for (const at of held) {
      const frame = yield* firstFrom(at.version);
      assert.strictEqual(frame._tag, "resumed");
      assert.deepStrictEqual(shown(applied(at, frame)), current);
    }
    return held.length;
  });

it.effect("resumes from every version it sent to what a snapshot shows now", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const bots = yield* Bots;
    const rooms = yield* Rooms;
    const sections = yield* Sections;
    const entries = yield* Entries;
    const say = (target: EntryTarget, botId: BotId, text: string) =>
      entries.append({
        target,
        entry: {
          _tag: "message",
          author: { _tag: "bot", botId },
          text,
          attachments: [],
          mentions: { _tag: "bots", ids: [] },
          delivery: { _tag: "delivered" },
          commandId: null,
        },
      });
    const [ana, ben, cid] = [
      yield* createBot("Ana"),
      yield* createBot("Ben"),
      yield* createBot("Cid"),
    ];
    const team = yield* rooms.create({
      commandId: command(),
      name: "Team",
      members: [ana.id, ben.id],
    });
    const seen = yield* followRoster;

    // Unread and read marks, a rename, sections and pins, rooms made, archived
    // and removed, and a bot deleted, which leaves its room short of members.
    const done = yield* say({ _tag: "conversation", botId: ana.id }, ana.id, "Done.");
    yield* say({ _tag: "conversation", botId: ben.id }, ben.id, "Read this.");
    yield* entries.markRead({ _tag: "conversation", botId: ana.id }, done.order);
    yield* bots.update({
      commandId: command(),
      botId: ben.id,
      changes: { profile: { name: "Benedict" } },
    });
    yield* sections.create({ commandId: command(), name: "Core", botId: ana.id });
    yield* bots.update({ commandId: command(), botId: ben.id, changes: { pinned: true } });
    const side = yield* rooms.create({
      commandId: command(),
      name: "Side",
      members: [ben.id, cid.id],
    });
    yield* say({ _tag: "room", roomId: side.id }, cid.id, "Over here.");
    // Both leave the strip as they are deleted, which nothing else tells.
    yield* rooms.update({
      commandId: command(),
      roomId: team.id,
      changes: { archived: true, pinned: true },
    });
    yield* bots.update({ commandId: command(), botId: cid.id, changes: { pinned: true } });
    yield* rooms.remove({ commandId: command(), roomId: team.id });
    yield* bots.remove({ commandId: command(), botId: cid.id, deleteFiles: false });
    // Last, changes each told of one conversation alone: on Telegram, and in the apps.
    const created = DateTime.formatIso(yield* DateTime.now);
    yield* sql`INSERT INTO telegram_conversations (bot_id, created_at) VALUES (${ana.id}, ${created})`;
    yield* sql`
      INSERT INTO telegram_bots
        (bot_id, telegram_id, username, managed, state, blocked, delivered_seq, created_at, updated_at)
      VALUES (${ana.id}, 700, 'ana_bot', 1, 'active', 0, 0, ${created}, ${created})
    `;
    yield* say({ _tag: "telegram", botId: ana.id }, ana.id, "On Telegram.");
    yield* say({ _tag: "conversation", botId: ben.id }, ben.id, "Last.");

    assert.isAtLeast(yield* everyVersionResumes(seen), 10);

    // From the version of a snapshot read now, there is nothing to send.
    const snapshot = yield* firstFrom(null);
    const again = yield* firstFrom(snapshot.version);
    assert.deepStrictEqual(
      again._tag === "resumed" ? [again.upsert, again.remove, again.version] : again._tag,
      [[], [], snapshot.version],
    );
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("resumes a room whose member's plan changed, told of the member alone", () =>
  Effect.gen(function* () {
    const control = yield* TestEngineControl;
    const [hal, ana] = [yield* member("Hal"), yield* member("Ana")];
    const room = yield* roomWith(hal, [ana]);
    yield* operatorWrites(room.id, [hal, ana], "Plan the launch.", to(hal));
    const turnId = yield* nextTurn(hal.bot.id);
    const seen = yield* followRoster;
    yield* control.turnWork({
      sessionId: hal.session,
      turnId,
      work: { plan: { steps: [{ text: "Pick a date", status: "running" }] }, littleOnes: [] },
    });
    yield* until(
      Effect.map(Ref.get(seen), (held) => {
        const item = held.at(-1)?.items.get(`room:${room.id}`);
        return (
          item?._tag === "room" && item.room.status === "active" && item.room.memberWork.length > 0
        );
      }),
    );
    yield* everyVersionResumes(seen);
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect(
  "starts from a snapshot when it cannot resume: another run's version, one never sent, or none",
  () =>
    Effect.gen(function* () {
      yield* createBot("Ana");
      const { version } = yield* firstFrom(null);
      const dot = version.lastIndexOf(".");
      const run = version.slice(0, dot);
      const told = Number(version.slice(dot + 1));
      for (const after of [
        `run_another.${told}`,
        `${run}.${told + 1}`,
        `${run}.-1`,
        `${run}.1.5`,
        `${run}.`,
        "nonsense",
      ]) {
        const frame = yield* firstFrom(RosterVersion.make(after));
        assert.strictEqual(frame._tag, "snapshot", after);
      }
    }).pipe(Effect.provide(TestDomain.layer)),
);
