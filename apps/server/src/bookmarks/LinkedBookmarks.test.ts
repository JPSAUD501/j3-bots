// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import {
  type BookmarkId,
  type BookmarkLibrary,
  BOOKMARKS_BAR,
  type LinkedBookmarkAnchor,
  type LinkedBookmarkChange,
  type LinkedBookmarkFolder,
  type LinkedBookmarks as BrowserBookmarks,
  type LinkedBookmarksEvent,
  OTHER_BOOKMARKS,
} from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestDomain from "../testing/domain.ts";
import { command } from "../testing/turns.ts";
import { Bookmarks } from "./Bookmarks.ts";
import { type BookmarksLink, LinkedBookmarks } from "./LinkedBookmarks.ts";

// A linked browser's bookmarks kept in step with J3 Bots' (decision 0159):
// the real library and pairs, over a fresh database, with a browser that
// keeps its bookmarks in memory and makes changes as Chrome's API does,
// each placed right after its anchor.

interface Held {
  readonly parent: string;
  title: string;
  url: string | null;
}

/** A browser's bookmarks: its bar is `1` and its other bookmarks `2`, as Chrome's. */
const fakeBrowser = Effect.gen(function* () {
  const nodes = new Map<string, Held>();
  const order = new Map<string, Array<string>>([
    ["1", []],
    ["2", []],
  ]);
  let next = 100;
  const snapshot = (): BrowserBookmarks => ({
    roots: { bar: ["1"], other: ["2"] },
    nodes: [...nodes].map(([id, node]) => {
      const index = (order.get(node.parent) ?? []).indexOf(id);
      return node.url === null
        ? { _tag: "folder", id, parent: node.parent, index, title: node.title }
        : { _tag: "link", id, parent: node.parent, index, title: node.title, url: node.url };
    }),
  });
  const shown = yield* SubscriptionRef.make(snapshot());
  const events = yield* PubSub.unbounded<LinkedBookmarksEvent>();

  const put = (id: string, parent: string, after: string | null) => {
    const siblings = order.get(parent) ?? [];
    const at = after === null ? 0 : siblings.indexOf(after) + 1;
    siblings.splice(at, 0, id);
    order.set(parent, siblings);
  };
  const take = (id: string) => {
    const node = nodes.get(id);
    if (node === undefined) return;
    const siblings = order.get(node.parent) ?? [];
    siblings.splice(siblings.indexOf(id), 1);
  };
  const removeTree = (id: string) => {
    for (const child of order.get(id) ?? []) removeTree(child);
    order.delete(id);
    nodes.delete(id);
  };
  const add = (parent: string, title: string, url: string | null, after: string | null = null) => {
    const id = String(next++);
    nodes.set(id, { parent, title, url });
    if (url === null) order.set(id, []);
    put(id, parent, after ?? (order.get(parent) ?? []).at(-1) ?? null);
    return id;
  };

  /** Applies `changes` as the extension does: a change it cannot make is passed over. */
  const write = (changes: ReadonlyArray<LinkedBookmarkChange>) =>
    Effect.gen(function* () {
      const made = new Map<BookmarkId, string>();
      const folderOf = (folder: LinkedBookmarkFolder) =>
        folder._tag === "root"
          ? folder.root === "bar"
            ? "1"
            : "2"
          : folder._tag === "node"
            ? folder.id
            : made.get(folder.ref);
      /** The node to go right after: `null` for first, `undefined` for one the browser lacks. */
      const anchorOf = (anchor: LinkedBookmarkAnchor) =>
        anchor === null
          ? null
          : anchor._tag === "node"
            ? nodes.has(anchor.id)
              ? anchor.id
              : undefined
            : made.get(anchor.ref);
      for (const change of changes) {
        if (change._tag === "update") {
          const node = nodes.get(change.id);
          if (node !== undefined) {
            node.title = change.title;
            if (change.url !== undefined) node.url = change.url;
          }
        } else if (change._tag === "remove") {
          take(change.id);
          removeTree(change.id);
        } else {
          const anchor = anchorOf(change.after);
          if (anchor === undefined) continue;
          const parent = anchor === null ? folderOf(change.parent) : nodes.get(anchor)?.parent;
          if (parent === undefined || !order.has(parent)) continue;
          if (change._tag === "create") {
            const id = String(next++);
            nodes.set(id, { parent, title: change.title, url: change.url ?? null });
            if (change.url === undefined) order.set(id, []);
            put(id, parent, anchor);
            made.set(change.ref, id);
          } else {
            const node = nodes.get(change.id);
            if (node === undefined) continue;
            take(change.id);
            nodes.set(change.id, { ...node, parent });
            put(change.id, parent, anchor);
          }
        }
      }
      const bookmarks = snapshot();
      yield* SubscriptionRef.set(shown, bookmarks);
      return { made: [...made].map(([ref, id]) => ({ ref, id })), bookmarks };
    });

  /** The person changed the browser's bookmarks: it tells its link. */
  const changed = Effect.suspend(() => {
    const bookmarks = snapshot();
    return SubscriptionRef.set(shown, bookmarks).pipe(
      Effect.andThen(PubSub.publish(events, { _tag: "bookmarks", bookmarks })),
    );
  });

  const link = (id: string) => ({
    link: id,
    events: Stream.unwrap(
      Effect.map(PubSub.subscribe(events), (subscription) =>
        Stream.concat(
          Stream.succeed<LinkedBookmarksEvent>({ _tag: "bookmarks", bookmarks: snapshot() }),
          Stream.fromSubscription(subscription),
        ),
      ),
    ),
    write,
  });

  /** The bookmarks as a tree of titles: each folder's own, in order. */
  const shapeOf = (bookmarks: BrowserBookmarks) => {
    const under = (parent: string): ReadonlyArray<string> =>
      bookmarks.nodes
        .filter((node) => node.parent === parent)
        .toSorted((a, b) => a.index - b.index)
        .flatMap((node) =>
          node._tag === "folder"
            ? [`${node.title}/`, ...under(node.id).map((title) => `  ${title}`)]
            : [node.title],
        );
    return { bar: under("1"), other: under("2") };
  };

  return {
    add,
    rename: (id: string, title: string) => {
      const node = nodes.get(id);
      if (node !== undefined) node.title = title;
    },
    remove: (id: string) => {
      take(id);
      removeTree(id);
    },
    changed,
    link,
    /** Waits until the browser's bookmarks have `shape`, as they are now or after a write. */
    has: (shape: ReturnType<typeof shapeOf>) =>
      SubscriptionRef.changes(shown).pipe(
        Stream.map(snapshot),
        Stream.filter((now) => JSON.stringify(shapeOf(now)) === JSON.stringify(shape)),
        Stream.runHead,
      ),
  };
});

const shapeOfLibrary = ({ bookmarks }: BookmarkLibrary) => {
  const under = (parent: BookmarkId): ReadonlyArray<string> =>
    bookmarks
      .filter((bookmark) => bookmark.parent === parent)
      .flatMap((bookmark) =>
        bookmark._tag === "folder"
          ? [`${bookmark.title}/`, ...under(bookmark.id).map((title) => `  ${title}`)]
          : [bookmark.title],
      );
  return { bar: under(BOOKMARKS_BAR), other: under(OTHER_BOOKMARKS) };
};

/** Waits until J3 Bots' bookmarks have `shape`. */
const libraryHas = (shape: ReturnType<typeof shapeOfLibrary>) =>
  Bookmarks.use((bookmarks) =>
    bookmarks.changes.pipe(
      Stream.filter((now) => JSON.stringify(shapeOfLibrary(now)) === JSON.stringify(shape)),
      Stream.runHead,
    ),
  );

const url = (title: string) => `https://${title.toLowerCase().replaceAll(" ", "-")}.example/`;

const addToLibrary = (parent: BookmarkId, title: string, folder = false) =>
  Bookmarks.use((bookmarks) =>
    bookmarks.add({
      commandId: command(),
      parent,
      bookmark: folder ? { _tag: "folder", title } : { _tag: "link", title, url: url(title) },
    }),
  );

const syncing = (link: BookmarksLink) =>
  LinkedBookmarks.use((linked) => linked.sync(link)).pipe(Effect.forkScoped);

it.effect("brings the two together the first time, with nothing twice", () =>
  Effect.gen(function* () {
    const chrome = yield* fakeBrowser;
    chrome.add("1", "News", url("News"));
    chrome.add("1", "Mail", url("Mail"));
    const work = chrome.add("1", "Work", null);
    chrome.add(work, "Docs", url("Docs"));
    chrome.add(work, "Sheets", url("Sheets"));
    yield* addToLibrary(BOOKMARKS_BAR, "News");
    const libraryWork = yield* addToLibrary(BOOKMARKS_BAR, "Work", true);
    yield* addToLibrary(libraryWork.id, "Docs");
    yield* addToLibrary(OTHER_BOOKMARKS, "Kept here");

    yield* syncing(chrome.link("link-of-chrome-0001"));
    const both = {
      bar: ["News", "Mail", "Work/", "  Docs", "  Sheets"],
      other: ["Kept here"],
    };
    yield* libraryHas(both);
    yield* chrome.has(both);
  }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect("takes each side's changes to the other, as they are made", () =>
  Effect.gen(function* () {
    const chrome = yield* fakeBrowser;
    const news = chrome.add("1", "News", url("News"));
    const work = chrome.add("1", "Work", null);
    chrome.add(work, "Docs", url("Docs"));
    yield* syncing(chrome.link("link-of-chrome-0002"));
    yield* libraryHas({ bar: ["News", "Work/", "  Docs"], other: [] });

    // Renamed in the browser.
    chrome.rename(news, "Morning news");
    yield* chrome.changed;
    yield* libraryHas({ bar: ["Morning news", "Work/", "  Docs"], other: [] });

    // Added and moved in J3 Bots.
    const bookmarks = yield* Bookmarks;
    const { bookmarks: now } = yield* bookmarks.library;
    const libraryWork = now.find((each) => each.title === "Work");
    const libraryNews = now.find((each) => each.title === "Morning news");
    assert.isDefined(libraryWork);
    assert.isDefined(libraryNews);
    yield* addToLibrary(OTHER_BOOKMARKS, "Recipes");
    yield* bookmarks.move({
      commandId: command(),
      bookmarkId: libraryNews.id,
      parent: libraryWork.id,
      index: 0,
    });
    yield* chrome.has({ bar: ["Work/", "  Morning news", "  Docs"], other: ["Recipes"] });

    // A folder removed in the browser goes with what it holds.
    chrome.remove(work);
    yield* chrome.changed;
    yield* libraryHas({ bar: [], other: ["Recipes"] });
  }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect("keeps what one side changed while the other removed it, apart", () =>
  Effect.gen(function* () {
    const chrome = yield* fakeBrowser;
    const work = chrome.add("1", "Work", null);
    chrome.add(work, "Docs", url("Docs"));
    const travel = chrome.add("1", "Travel", url("Travel"));
    const first = yield* syncing(chrome.link("link-of-chrome-0003"));
    yield* libraryHas({ bar: ["Work/", "  Docs", "Travel"], other: [] });
    yield* chrome.has({ bar: ["Work/", "  Docs", "Travel"], other: [] });
    yield* Fiber.interrupt(first);

    // Apart: the browser removes the folder and renames a bookmark J3 Bots renames too.
    chrome.remove(work);
    chrome.rename(travel, "Trips");
    const bookmarks = yield* Bookmarks;
    const { bookmarks: now } = yield* bookmarks.library;
    const libraryWork = now.find((each) => each.title === "Work");
    const libraryTravel = now.find((each) => each.title === "Travel");
    assert.isDefined(libraryWork);
    assert.isDefined(libraryTravel);
    yield* addToLibrary(libraryWork.id, "Plans");
    yield* bookmarks.edit({
      commandId: command(),
      bookmarkId: libraryTravel.id,
      title: "Holidays",
      url: url("Travel"),
    });

    // Together again: the folder stays with what is new in it, and the browser's name wins.
    yield* syncing(chrome.link("link-of-chrome-0003"));
    const both = { bar: ["Work/", "  Plans", "Trips"], other: [] };
    yield* libraryHas(both);
    yield* chrome.has(both);
  }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);
