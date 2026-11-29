// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import { BrowserTabRef, type EntryTarget, Invalid, type MessagePage } from "@j3-bots/contracts";
import { PAGES_LINE } from "@j3-bots/prompts";
import * as Effect from "effect/Effect";
import * as TestDomain from "../testing/domain.ts";
import { finish, member, roomWith } from "../testing/rooms.ts";
import { command, conversation, flushed, nextTurn, received } from "../testing/turns.ts";
import { Pipeline } from "./Pipeline.ts";

/** The operator writes `text` to `target`, asking about `pages`. */
const write = (target: EntryTarget, text: string, pages: ReadonlyArray<MessagePage>) =>
  Effect.gen(function* () {
    return yield* (yield* Pipeline).sendMessage({
      commandId: command(),
      target,
      text,
      attachments: [],
      pages,
    });
  });

const tab = BrowserTabRef.make("tab-search");
const search = (at: number): MessagePage => ({
  tab,
  url: "https://example.com/search?q=hello",
  title: "Search",
  asked: { _tag: "selection", text: "What are you thinking?" },
  at,
});

it.effect(
  "keeps the pages a message asks about and shows them to its bot where they were put, with the tab its tools take",
  () =>
    Effect.gen(function* () {
      const ana = yield* member("Ana");
      const toAna: EntryTarget = { _tag: "conversation", botId: ana.bot.id };
      yield* write(toAna, "Hello.", []);
      yield* flushed(ana.bot.id);
      yield* finish(ana, yield* nextTurn(ana.bot.id), [ana]);

      const id = yield* write(toAna, "What does this mean?", [search("What does this".length)]);
      const kept = (yield* conversation(ana.bot.id)).find((entry) => entry.id === id);
      assert.deepStrictEqual(kept?._tag === "message" ? kept.pages : undefined, [
        search("What does this".length),
      ]);
      yield* flushed(ana.bot.id);
      const envelope = (yield* received(ana.session)).at(-1)?.text ?? "";
      assert.include(envelope, 'What does this<page n="1"/> mean?');
      assert.include(envelope, PAGES_LINE);
      assert.match(
        envelope,
        /<data-[0-9a-f]+ source="page" n="1" tab="tab-search" url="https:\/\/example\.com\/search\?q=hello" title="Search" asked="selection">\nWhat are you thinking\?\n<\/data-/u,
      );
    }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("refuses pages in a room, and places that do not fit the text, writing nothing", () =>
  Effect.gen(function* () {
    const [hal, ana] = yield* Effect.all([member("Hal"), member("Ana")]);
    const room = yield* roomWith(hal, [ana]);
    const toAna: EntryTarget = { _tag: "conversation", botId: ana.bot.id };
    const before = (yield* conversation(ana.bot.id)).length;
    const outcomes = [
      yield* Effect.flip(write({ _tag: "room", roomId: room.id }, "Look.", [search(0)])),
      yield* Effect.flip(write(toAna, "Look.", [search(6)])),
      yield* Effect.flip(write(toAna, "Look at both.", [search(8), search(2)])),
    ];
    for (const error of outcomes) {
      assert.deepStrictEqual(error, new Invalid({ reason: "pages" }));
    }
    assert.strictEqual((yield* conversation(ana.bot.id)).length, before);
  }).pipe(Effect.provide(TestDomain.layer)),
);
