// SPDX-License-Identifier: AGPL-3.0-or-later
import { type BookmarksClient, Cell, type Synced } from "@j3-bots/client-runtime";
import {
  type Bookmark,
  BookmarkId,
  type BookmarkLibrary,
  BOOKMARKS_BAR,
  type BotId,
  NotFound,
  OTHER_BOOKMARKS,
} from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";

// The person's bookmarks, kept in memory for the gallery and development as
// the server keeps them: in folders, in order, and changed as asked.

const at = DateTime.makeUnsafe("2026-03-02T09:00:00Z");
const person = { _tag: "person" } as const;

const link = (id: string, parent: BookmarkId, title: string, url: string): Bookmark => ({
  _tag: "link",
  id: BookmarkId.make(id),
  parent,
  addedBy: person,
  addedAt: at,
  title,
  url,
});

/** A few invented sites on the bar, a folder of them, and `botId`'s own folder when given. */
const sampleLibrary = (botId: BotId | null): ReadonlyArray<Bookmark> => {
  const errands = BookmarkId.make("bm_errands");
  const botFolder = BookmarkId.make("bm_bot");
  return [
    link("bm_bakery", BOOKMARKS_BAR, "Corner Bakery", "https://bakery.example/"),
    link("bm_news", BOOKMARKS_BAR, "Neighborhood News", "https://news.example/"),
    {
      _tag: "folder",
      id: errands,
      parent: BOOKMARKS_BAR,
      addedBy: person,
      addedAt: at,
      title: "Errands",
      ownedBy: null,
    },
    link("bm_mail", BOOKMARKS_BAR, "Mail", "https://mail.example/"),
    link("bm_library", errands, "City Library · Renewals", "https://library.example/renew"),
    link("bm_tickets", errands, "City Tickets", "https://tickets.example/"),
    ...(botId === null
      ? []
      : [
          {
            _tag: "folder",
            id: botFolder,
            parent: OTHER_BOOKMARKS,
            addedBy: { _tag: "bot", botId },
            addedAt: at,
            title: "Scout",
            ownedBy: botId,
          } satisfies Bookmark,
          {
            ...link(
              "bm_flight",
              botFolder,
              "Flights to Lisbon, Friday",
              "https://flights.example/lis",
            ),
            addedBy: { _tag: "bot", botId },
          } satisfies Bookmark,
        ]),
  ];
};

/** The bookmarks client the gallery's browser uses: the sample library, changed as asked. */
export function sampleBookmarks(botId: BotId | null = null): BookmarksClient {
  let bookmarks = sampleLibrary(botId);
  const state = new Cell<Synced<BookmarkLibrary>>({
    _tag: "ready",
    value: { bookmarks },
    stale: false,
  });
  let made = 0;
  const publish = () => state.set({ _tag: "ready", value: { bookmarks }, stale: false });
  /** `bookmarks` with `id` taken out and put at `index` among `parent`'s own. */
  const placed = (id: BookmarkId, parent: BookmarkId, index: number, change: Bookmark) => {
    const rest = bookmarks.filter((each) => each.id !== id);
    const siblings = rest.filter((each) => each.parent === parent);
    const before = siblings[Math.min(index, siblings.length)];
    const at = before === undefined ? rest.length : rest.indexOf(before);
    return [...rest.slice(0, at), { ...change, parent }, ...rest.slice(at)];
  };
  const done = <A>(value: A) => Promise.resolve({ _tag: "done", value } as const);
  return {
    supported: new Cell(true),
    state,
    add: (parent, asked, index) => {
      made += 1;
      const id = BookmarkId.make(`bm_sample_${made}`);
      const added: Bookmark =
        asked._tag === "link"
          ? { ...asked, id, parent, addedBy: person, addedAt: at }
          : { ...asked, id, parent, addedBy: person, addedAt: at, ownedBy: null };
      bookmarks = placed(id, parent, index ?? Number.MAX_SAFE_INTEGER, added);
      publish();
      return done(added);
    },
    edit: (bookmarkId, title, url) => {
      bookmarks = bookmarks.map((each) =>
        each.id !== bookmarkId
          ? each
          : each._tag === "link"
            ? { ...each, title, url: url ?? each.url }
            : { ...each, title },
      );
      publish();
      const edited = bookmarks.find((each) => each.id === bookmarkId);
      return edited === undefined
        ? Promise.resolve({
            _tag: "failed",
            failure: { _tag: "refused", error: new NotFound({ resource: "bookmark" }) },
          } as const)
        : done(edited);
    },
    move: (bookmarkId, parent, index) => {
      const moving = bookmarks.find((each) => each.id === bookmarkId);
      if (moving !== undefined) bookmarks = placed(bookmarkId, parent, index, moving);
      publish();
      return done(undefined);
    },
    remove: (bookmarkId) => {
      // A folder goes with everything in it, however deep.
      const gone = new Set([bookmarkId]);
      for (let size = 0; size !== gone.size;) {
        size = gone.size;
        for (const each of bookmarks) if (gone.has(each.parent)) gone.add(each.id);
      }
      bookmarks = bookmarks.filter((each) => !gone.has(each.id));
      publish();
      return done(undefined);
    },
  };
}
