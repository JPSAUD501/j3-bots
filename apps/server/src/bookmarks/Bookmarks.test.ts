// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import {
  type Bookmark,
  type BookmarkId,
  BOOKMARKS_BAR,
  type BotId,
  OTHER_BOOKMARKS,
} from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as TestDomain from "../testing/domain.ts";
import { command, createBot, engineSession } from "../testing/turns.ts";
import { Bots } from "../bots/Bots.ts";
import { BotTools } from "../tools/BotTools.ts";
import { Bookmarks } from "./Bookmarks.ts";

let calls = 0;

/** A bot's call to `browser_bookmarks`, as its harness makes it. */
const bookmarksAs = (botId: BotId, args: Schema.Json) =>
  Effect.gen(function* () {
    const sessionId = yield* engineSession(botId);
    return yield* (yield* BotTools).call({
      requestId: `bookmarks-${++calls}`,
      sessionId,
      tool: "browser_bookmarks",
      arguments: args,
    });
  });

/** The library as a tree of titles: each folder's own, in order. */
const shape = Effect.gen(function* () {
  const { bookmarks } = yield* (yield* Bookmarks).library;
  const under = (parent: BookmarkId): ReadonlyArray<string> =>
    bookmarks
      .filter((bookmark) => bookmark.parent === parent)
      .flatMap((bookmark) =>
        bookmark._tag === "folder"
          ? [`${bookmark.title}/`, ...under(bookmark.id).map((title) => `  ${title}`)]
          : [bookmark.title],
      );
  return { bar: under(BOOKMARKS_BAR), other: under(OTHER_BOOKMARKS) };
});

const link = (title: string) => ({
  _tag: "link" as const,
  title,
  url: `https://${title.toLowerCase().replaceAll(" ", "-")}.example/`,
});

const addTo = (parent: BookmarkId, bookmark: ReturnType<typeof link>, index?: number) =>
  Bookmarks.use((bookmarks) =>
    bookmarks.add({
      commandId: command(),
      parent,
      bookmark,
      ...(index === undefined ? {} : { index }),
    }),
  );

const folderIn = (parent: BookmarkId, title: string) =>
  Bookmarks.use((bookmarks) =>
    bookmarks.add({ commandId: command(), parent, bookmark: { _tag: "folder", title } }),
  );

const valueOf = (reply: { readonly _tag: string }) => ("value" in reply ? reply.value : reply);

it.effect("keeps each folder's order as bookmarks are added, moved and deleted", () =>
  Effect.gen(function* () {
    const bookmarks = yield* Bookmarks;
    const news = yield* addTo(BOOKMARKS_BAR, link("News"));
    yield* addTo(BOOKMARKS_BAR, link("Mail"));
    yield* addTo(BOOKMARKS_BAR, link("Maps"), 0);
    const travel = yield* folderIn(OTHER_BOOKMARKS, "Travel");
    const trains = yield* folderIn(travel.id, "Trains");
    yield* addTo(trains.id, link("Timetable"));
    assert.deepStrictEqual(yield* shape, {
      bar: ["Maps", "News", "Mail"],
      other: ["Travel/", "  Trains/", "    Timetable"],
    });

    // Moved to the bar, the folder brings what it holds.
    yield* bookmarks.move({
      commandId: command(),
      bookmarkId: travel.id,
      parent: BOOKMARKS_BAR,
      index: 1,
    });
    yield* bookmarks.move({
      commandId: command(),
      bookmarkId: news.id,
      parent: trains.id,
      index: 0,
    });
    assert.deepStrictEqual(yield* shape, {
      bar: ["Maps", "Travel/", "  Trains/", "    News", "    Timetable", "Mail"],
      other: [],
    });

    // A folder deleted takes everything in it.
    yield* bookmarks.remove({ commandId: command(), bookmarkId: travel.id });
    assert.deepStrictEqual(yield* shape, { bar: ["Maps", "Mail"], other: [] });
    assert.strictEqual((yield* bookmarks.library).bookmarks.length, 2);
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("refuses what a tree cannot take, and changes nothing", () =>
  Effect.gen(function* () {
    const bookmarks = yield* Bookmarks;
    const travel = yield* folderIn(BOOKMARKS_BAR, "Travel");
    const trains = yield* folderIn(travel.id, "Trains");
    const maps = yield* addTo(BOOKMARKS_BAR, link("Maps"));
    const before = yield* shape;

    const refusal = <A, E extends { readonly _tag: string }, R>(effect: Effect.Effect<A, E, R>) =>
      Effect.map(Effect.flip(effect), (error) =>
        "reason" in error ? `${error._tag}:${String(error.reason)}` : error._tag,
      );
    assert.strictEqual(
      yield* refusal(
        bookmarks.move({
          commandId: command(),
          bookmarkId: travel.id,
          parent: trains.id,
          index: 0,
        }),
      ),
      "Invalid:bookmark",
    );
    assert.strictEqual(
      yield* refusal(addTo(maps.id, link("Inside a bookmark"))),
      "Invalid:bookmark",
    );
    assert.strictEqual(
      yield* refusal(bookmarks.remove({ commandId: command(), bookmarkId: BOOKMARKS_BAR })),
      "Invalid:bookmark",
    );
    assert.strictEqual(
      yield* refusal(
        bookmarks.edit({
          commandId: command(),
          bookmarkId: travel.id,
          title: "Trips",
          url: "https://trips.example/",
        }),
      ),
      "Invalid:bookmark",
    );
    assert.deepStrictEqual(yield* shape, before);
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect(
  "lets a bot find the person's bookmarks, and add only into a folder of its own, wherever the person puts it",
  () =>
    Effect.gen(function* () {
      const bookmarks = yield* Bookmarks;
      const ana = yield* createBot("Ana");
      const travel = yield* folderIn(BOOKMARKS_BAR, "Travel");
      const trains = yield* addTo(travel.id, link("Night trains"));

      const found = valueOf(
        yield* bookmarksAs(ana.id, { action: "search", query: "night TRAINS" }),
      );
      assert.deepStrictEqual(found, {
        status: "found",
        bookmarks: [
          {
            id: trains.id,
            title: "Night trains",
            url: "https://night-trains.example/",
            folder: "Bookmarks bar / Travel",
            addedByYou: false,
          },
        ],
        more: false,
      });

      const added = valueOf(
        yield* bookmarksAs(ana.id, {
          action: "add",
          url: "https://ferries.example/",
          title: "Ferries",
        }),
      );
      assert.deepInclude(added, { status: "added", folder: "Other bookmarks / Ana" });
      const own = (yield* bookmarks.library).bookmarks.find(
        (bookmark): bookmark is Extract<Bookmark, { _tag: "folder" }> =>
          bookmark._tag === "folder" && bookmark.ownedBy === ana.id,
      );
      assert.isDefined(own);

      // The person moves and renames it; the bot's next page still goes there.
      yield* bookmarks.move({
        commandId: command(),
        bookmarkId: own?.id ?? travel.id,
        parent: travel.id,
        index: 0,
      });
      yield* bookmarks.edit({
        commandId: command(),
        bookmarkId: own?.id ?? travel.id,
        title: "Ana's finds",
      });
      yield* bookmarksAs(ana.id, { action: "add", url: "https://buses.example/", title: "Buses" });
      assert.deepStrictEqual(yield* shape, {
        bar: ["Travel/", "  Ana's finds/", "    Ferries", "    Buses", "  Night trains"],
        other: [],
      });

      // Into any other folder, or to take one away, is refused, and changes nothing.
      const before = yield* shape;
      const elsewhere = yield* bookmarksAs(ana.id, {
        action: "add",
        url: "https://cars.example/",
        title: "Cars",
        folder: travel.id,
      });
      assert.strictEqual(elsewhere._tag, "refused");
      const removing = yield* bookmarksAs(ana.id, { action: "delete", folder: travel.id });
      assert.strictEqual(removing._tag, "refused");
      assert.deepStrictEqual(yield* shape, before);
    }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("adds a bot's page once for a call its bridge forwards again", () =>
  Effect.gen(function* () {
    const ana = yield* createBot("Ana");
    const sessionId = yield* engineSession(ana.id);
    const call = {
      requestId: "bookmarks-forwarded",
      sessionId,
      tool: "browser_bookmarks",
      arguments: { action: "add", url: "https://ferries.example/", title: "Ferries" },
    };
    const tools = yield* BotTools;
    yield* tools.call(call);
    yield* tools.call(call);
    assert.deepStrictEqual(yield* shape, { bar: [], other: ["Ana/", "  Ferries"] });
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect(
  "leaves a deleted bot's folder and what it added to the person, no longer any bot's",
  () =>
    Effect.gen(function* () {
      const bookmarks = yield* Bookmarks;
      const ana = yield* createBot("Ana");
      yield* bookmarksAs(ana.id, {
        action: "add",
        url: "https://ferries.example/",
        title: "Ferries",
      });
      yield* (yield* Bots).remove({ commandId: command(), botId: ana.id, deleteFiles: false });
      assert.deepStrictEqual(yield* shape, { bar: [], other: ["Ana/", "  Ferries"] });
      const { bookmarks: kept } = yield* bookmarks.library;
      const folder = kept.find((bookmark) => bookmark._tag === "folder");
      const ferries = kept.find((bookmark) => bookmark._tag === "link");
      assert.strictEqual(folder?._tag === "folder" ? folder.ownedBy : undefined, null);
      assert.deepStrictEqual(ferries?.addedBy, { _tag: "bot", botId: null });
    }).pipe(Effect.provide(TestDomain.layer)),
);
