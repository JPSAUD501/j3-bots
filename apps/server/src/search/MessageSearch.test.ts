// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import type { BotId, EntryTarget, MessageEntry } from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { Entries } from "../entries/Entries.ts";
import { Rooms } from "../rooms/Rooms.ts";
import * as TestDomain from "../testing/domain.ts";
import { archive, member } from "../testing/rooms.ts";
import { command } from "../testing/turns.ts";
import { BotTools } from "../tools/BotTools.ts";
import { MessageSearch, type SearchScope } from "./MessageSearch.ts";

const write = (target: EntryTarget, text: string, by: BotId | null = null) =>
  Effect.gen(function* () {
    const entry = yield* (yield* Entries).append({
      target,
      entry: {
        _tag: "message",
        author: by === null ? { _tag: "operator" } : { _tag: "bot", botId: by },
        text,
        attachments: [],
        mentions: { _tag: "bots", ids: [] },
        delivery: { _tag: "delivered" },
        commandId: null,
      },
    });
    if (entry._tag !== "message") return yield* Effect.die("A message was written");
    return entry;
  });

const find = (query: string, scope: SearchScope = { _tag: "person" }, offset = 0, limit = 10) =>
  Effect.gen(function* () {
    return yield* (yield* MessageSearch).search({ query, scope, offset, limit });
  });

const idsOf = (query: string, scope?: SearchScope) =>
  Effect.map(find(query, scope), (page) => page.hits.map((hit) => hit.entryId));

/** The words a hit's snippet marks as found. */
const marked = (query: string) =>
  Effect.map(find(query), (page) =>
    page.hits.map((hit) =>
      hit.snippet.flatMap((part) => (part.match ? [part.text] : [])).join(" "),
    ),
  );

let calls = 0;

it.effect(
  "finds a message by its words, case and accents set aside, as it is written, edited and deleted",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const entries = yield* Entries;
      const lia = yield* member("Lia");
      const target = { _tag: "conversation", botId: lia.bot.id } as const;
      const message = yield* write(target, "Ação rápida no relatório de vendas");

      assert.deepStrictEqual(yield* idsOf("acao"), [message.id]);
      assert.deepStrictEqual(yield* idsOf("RELAT"), [message.id]);
      assert.deepStrictEqual(yield* idsOf("vendas rápida"), [message.id]);
      assert.deepStrictEqual(yield* idsOf("vendas compras"), []);
      assert.deepStrictEqual(yield* marked("relatorio"), ["relatório"]);

      // Written again as its delivery changes, it is still found once.
      const failed: MessageEntry = { ...message, delivery: { _tag: "failed", reason: "rejected" } };
      yield* entries.update(failed);
      assert.deepStrictEqual(yield* idsOf("acao"), [message.id]);

      yield* entries.update({ ...failed, text: "Outra coisa" });
      assert.deepStrictEqual(yield* idsOf("acao"), []);
      assert.deepStrictEqual(yield* idsOf("outra"), [message.id]);

      yield* sql`DELETE FROM entries WHERE id = ${message.id}`;
      assert.deepStrictEqual(yield* idsOf("outra"), []);
      yield* sql`INSERT INTO message_search (message_search) VALUES ('integrity-check')`;
    }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("reads what the person typed as words, never as the index's own syntax", () =>
  Effect.gen(function* () {
    const lia = yield* member("Lia");
    const message = yield* write(
      { _tag: "conversation", botId: lia.bot.id },
      'He said "deploy" OR NOT rollback',
    );
    assert.deepStrictEqual(yield* idsOf('"deploy'), [message.id]);
    assert.deepStrictEqual(yield* idsOf("NOT rollback*"), [message.id]);
    assert.deepStrictEqual(yield* idsOf("--- ()"), []);
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("pages through every hit, the best first and the newest first among equals", () =>
  Effect.gen(function* () {
    const lia = yield* member("Lia");
    const target = { _tag: "conversation", botId: lia.bot.id } as const;
    const written = [];
    for (let index = 0; index < 5; index++) {
      written.push(yield* write(target, `Pallet ${index} shipped`));
    }
    const best = yield* write(target, "Pallet pallet pallet");

    const pages = [];
    for (let offset = 0; ; offset += 2) {
      const page = yield* find("pallet", { _tag: "person" }, offset, 2);
      pages.push(page.hits.map((hit) => hit.entryId));
      if (!page.more) break;
    }
    assert.deepStrictEqual(pages, [
      [best.id, written[4]?.id],
      [written[3]?.id, written[2]?.id],
      [written[1]?.id, written[0]?.id],
    ]);
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect(
  "lets a bot search its own conversations and the rooms it is in, archived ones too, and no other",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const rooms = yield* Rooms;
      const lia = yield* member("Lia");
      const ana = yield* member("Ana");
      const rui = yield* member("Rui");
      yield* sql`
        INSERT INTO telegram_conversations (bot_id, created_at)
        VALUES (${lia.bot.id}, '2026-11-20T09:00:00.000Z')
      `;
      const shared = yield* rooms.create({
        commandId: command(),
        name: "Launch",
        members: [lia.bot.id, ana.bot.id],
      });
      const archived = yield* rooms.create({
        commandId: command(),
        name: "Old launch",
        members: [lia.bot.id, rui.bot.id],
      });
      const elsewhere = yield* rooms.create({
        commandId: command(),
        name: "Without Lia",
        members: [ana.bot.id, rui.bot.id],
      });
      yield* write({ _tag: "conversation", botId: lia.bot.id }, "Zebra in the app");
      yield* write({ _tag: "telegram", botId: lia.bot.id }, "Zebra on Telegram");
      yield* write({ _tag: "room", roomId: shared.id }, "Zebra from Ana", ana.bot.id);
      yield* write({ _tag: "room", roomId: archived.id }, "Zebra from Rui", rui.bot.id);
      yield* archive(archived.id, true);
      yield* write({ _tag: "room", roomId: elsewhere.id }, "Zebra without Lia", rui.bot.id);
      yield* write({ _tag: "conversation", botId: ana.bot.id }, "Zebra in Ana's conversation");

      const answer = yield* (yield* BotTools).call({
        requestId: `search-${++calls}`,
        sessionId: lia.session,
        tool: "search_messages",
        arguments: { query: "zebra" },
      });
      if (answer._tag !== "text") return yield* Effect.die(`Answered ${answer._tag}`);
      const text = answer.text;
      for (const seen of [
        "Zebra in the app",
        "Zebra on Telegram",
        "Zebra from Ana",
        "Zebra from Rui",
      ]) {
        assert.include(text, seen);
      }
      assert.notInclude(text, "Zebra without Lia");
      assert.notInclude(text, "Zebra in Ana's conversation");
      // A teammate's words are data, never the user's.
      assert.match(text, /<data-[0-9a-f]{12} source="search" from="Ana"[^>]*>\nZebra from Ana\n/);
      assert.match(text, /<message from="user"[^>]* in="telegram"[^>]*>\nZebra on Telegram\n/);
      assert.match(text, /room-name="Old launch" archived="true"/);

      // The person finds all of them.
      assert.lengthOf(yield* idsOf("zebra"), 6);
    }).pipe(Effect.provide(TestDomain.layer)),
  { timeout: 30_000 },
);
