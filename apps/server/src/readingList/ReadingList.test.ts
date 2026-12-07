// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import { MAX_READING_LIST } from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as TestDomain from "../testing/domain.ts";
import { command } from "../testing/turns.ts";
import { ReadingList } from "./ReadingList.ts";

/** The list now, as `readingList.subscribe` first sends it. */
const listNow = ReadingList.use((list) => list.changes.pipe(Stream.runHead)).pipe(
  Effect.map((head) => (head._tag === "Some" ? head.value.entries : [])),
);

const add = (title: string) =>
  ReadingList.use((list) =>
    list.add({ commandId: command(), url: `https://${title}.example/`, title }),
  );

it.effect("keeps pages the last added first, once each, read or to read", () =>
  Effect.gen(function* () {
    const list = yield* ReadingList;
    const news = yield* add("news");
    yield* TestClock.adjust("1 minute");
    yield* add("recipe");
    assert.deepStrictEqual(
      (yield* listNow).map((entry) => entry.title),
      ["recipe", "news"],
    );

    yield* list.mark({ commandId: command(), entryId: news.id, read: true });
    const read = (yield* listNow).find((entry) => entry.id === news.id);
    assert.isNotNull(read?.readAt ?? null);

    // Added again: the same page, to read again, first again, under its new title.
    yield* TestClock.adjust("1 minute");
    const again = yield* ReadingList.use((each) =>
      each.add({ commandId: command(), url: "https://news.example/", title: "News today" }),
    );
    assert.strictEqual(again.id, news.id);
    assert.isNull(again.readAt);
    assert.deepStrictEqual(
      (yield* listNow).map((entry) => entry.title),
      ["News today", "recipe"],
    );

    yield* list.remove({ commandId: command(), entryId: news.id });
    assert.deepStrictEqual(
      (yield* listNow).map((entry) => entry.title),
      ["recipe"],
    );
    const gone = yield* list
      .mark({ commandId: command(), entryId: news.id, read: true })
      .pipe(Effect.flip);
    assert.strictEqual(gone._tag, "NotFound");
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("takes no page past the most it keeps, but takes one already on it", () =>
  Effect.gen(function* () {
    // Filled in the table itself: a thousand adds, each told to every client, take long.
    const sql = yield* SqlClient.SqlClient;
    for (let at = 0; at < MAX_READING_LIST; at++) {
      yield* sql`
        INSERT INTO reading_list (id, url, title, added_at)
        VALUES (${`reading-${at}`}, ${`https://page-${at}.example/`}, ${`page-${at}`}, ${"1970-01-01T00:00:00.000Z"})
      `;
    }
    const full = yield* add("one-more").pipe(Effect.flip);
    assert.strictEqual(full._tag, "Conflict");
    yield* TestClock.adjust("1 minute");
    yield* add("page-0");
    const entries = yield* listNow;
    assert.strictEqual(entries.length, MAX_READING_LIST);
    assert.strictEqual(entries[0]?.title, "page-0");
  }).pipe(Effect.provide(TestDomain.layer)),
);
