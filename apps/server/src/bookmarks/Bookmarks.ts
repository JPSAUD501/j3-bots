// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  Bookmark,
  BookmarkId,
  BookmarkLibrary,
  type BookmarkMaker,
  BotId,
  type CommandId,
  Conflict,
  FolderTitle,
  Invalid,
  MAX_BOOKMARKS,
  type NewBookmark,
  NotFound,
  OTHER_BOOKMARKS,
} from "@j3-bots/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { CommandReceipts } from "../commands/CommandReceipts.ts";
import { Ids } from "../Ids.ts";
import { Time, timeText } from "../persistence/columns.ts";

const Row = Schema.Struct({
  id: BookmarkId,
  parent_id: Schema.NullOr(BookmarkId),
  kind: Schema.Literals(["root", "folder", "link"]),
  title: Schema.String,
  url: Schema.NullOr(Schema.String),
  added_by: Schema.Literals(["person", "bot"]),
  added_by_bot: Schema.NullOr(BotId),
  owner_bot: Schema.NullOr(BotId),
  created_at: Time,
});
type Row = typeof Row.Type;

/** A row as clients read it; `null` for a root, which no client is sent. */
const toBookmark = (row: Row): Bookmark | null => {
  if (row.kind === "root" || row.parent_id === null) return null;
  const placed = {
    id: row.id,
    parent: row.parent_id,
    addedBy:
      row.added_by === "person"
        ? ({ _tag: "person" } as const)
        : ({ _tag: "bot", botId: row.added_by_bot } as const),
    addedAt: row.created_at,
  };
  // The table's checks give every bookmark an address, and nothing else one.
  return row.kind === "link"
    ? { _tag: "link", ...placed, title: row.title, url: row.url ?? "" }
    : { _tag: "folder", ...placed, title: row.title, ownedBy: row.owner_bot };
};

const isFolderTitle = Schema.is(FolderTitle);

/**
 * The person's bookmarks (decision 0113): a tree under the bar and the other
 * bookmarks, which every paired client lists and changes. A bot reads the
 * library and adds only to its own folder, which is made the first time it
 * adds; nothing here lets a bot change or delete a bookmark.
 */
export class Bookmarks extends Context.Service<
  Bookmarks,
  {
    readonly library: Effect.Effect<BookmarkLibrary>;
    /** The library now, then again after each change has committed, whoever made it. */
    readonly changes: Stream.Stream<BookmarkLibrary>;
    readonly add: (input: {
      readonly commandId: CommandId;
      readonly parent: BookmarkId;
      readonly index?: number;
      readonly bookmark: NewBookmark;
    }) => Effect.Effect<Bookmark, NotFound | Invalid | Conflict>;
    readonly edit: (input: {
      readonly commandId: CommandId;
      readonly bookmarkId: BookmarkId;
      readonly title: string;
      readonly url?: string;
    }) => Effect.Effect<Bookmark, NotFound | Invalid | Conflict>;
    readonly move: (input: {
      readonly commandId: CommandId;
      readonly bookmarkId: BookmarkId;
      readonly parent: BookmarkId;
      readonly index: number;
    }) => Effect.Effect<void, NotFound | Invalid | Conflict>;
    readonly remove: (input: {
      readonly commandId: CommandId;
      readonly bookmarkId: BookmarkId;
    }) => Effect.Effect<void, NotFound | Invalid | Conflict>;
    /**
     * Adds a bookmark a bot found to the end of the bot's own folder, made
     * under the other bookmarks and named `folderTitle` the first time. The
     * bot's folder is wherever the person put it, under whatever name.
     */
    readonly addFromBot: (input: {
      readonly commandId: CommandId;
      readonly botId: BotId;
      readonly folderTitle: string;
      readonly title: string;
      readonly url: string;
    }) => Effect.Effect<Bookmark, Conflict>;
    /**
     * Tells the clients again once a bot is deleted: the database left its
     * folder and what it added to the person, and the library now says so.
     */
    readonly botRemoved: Effect.Effect<void>;
  }
>()("@j3-bots/server/bookmarks/Bookmarks") {}

export const layer = Layer.effect(
  Bookmarks,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const receipts = yield* CommandReceipts;
    const ids = yield* Ids;

    const listRows = SqlSchema.findAll({
      Request: Schema.Void,
      Result: Row,
      execute: () => sql`
        SELECT id, parent_id, kind, title, url, added_by, added_by_bot, owner_bot, created_at
        FROM bookmarks ORDER BY parent_id, position, id
      `,
    });
    const rowsNow = listRows(undefined).pipe(Effect.orDie);

    const libraryOf = (rows: ReadonlyArray<Row>): BookmarkLibrary => ({
      bookmarks: rows.flatMap((row) => toBookmark(row) ?? []),
    });

    const current = yield* SubscriptionRef.make(libraryOf(yield* rowsNow));
    /** Tells subscribers the library as committed now; serialized, so the last read wins. */
    const publish = SubscriptionRef.updateEffect(current, () => Effect.map(rowsNow, libraryOf));

    /** The tree as stored now, read inside the change's transaction. */
    const tree = Effect.map(rowsNow, (rows) => {
      const byId = new Map(rows.map((row) => [row.id, row]));
      const children = (parent: BookmarkId) => rows.filter((row) => row.parent_id === parent);
      /** Whether `id` is `ancestor` or lies anywhere under it. */
      const within = (id: BookmarkId, ancestor: BookmarkId): boolean => {
        for (let at = byId.get(id); at !== undefined;) {
          if (at.id === ancestor) return true;
          at = at.parent_id === null ? undefined : byId.get(at.parent_id);
        }
        return false;
      };
      return { rows, byId, children, within };
    });

    const require = (byId: ReadonlyMap<BookmarkId, Row>, id: BookmarkId) => {
      const row = byId.get(id);
      return row === undefined
        ? Effect.fail(new NotFound({ resource: "bookmark" }))
        : Effect.succeed(row);
    };

    /** A folder to put something in: a root or a folder, never a bookmark. */
    const requireFolder = Effect.fnUntraced(function* (
      byId: ReadonlyMap<BookmarkId, Row>,
      id: BookmarkId,
    ) {
      const row = yield* require(byId, id);
      if (row.kind === "link") return yield* new Invalid({ reason: "bookmark" });
      return row;
    });

    /** Writes `parent`'s order as `order` gives it. */
    const order = Effect.fnUntraced(function* (
      parent: BookmarkId,
      order: ReadonlyArray<BookmarkId>,
    ) {
      const at = timeText(yield* DateTime.now);
      for (const [position, id] of order.entries()) {
        yield* sql`
          UPDATE bookmarks SET parent_id = ${parent}, position = ${position}, updated_at = ${at}
          WHERE id = ${id} AND (parent_id IS NOT ${parent} OR position != ${position})
        `.pipe(Effect.orDie);
      }
    });

    /** `ids` with `id` put at `index`, or last past the end. */
    const inserted = (
      ids: ReadonlyArray<BookmarkId>,
      id: BookmarkId,
      index: number | undefined,
    ) => {
      const at = index === undefined ? ids.length : Math.min(index, ids.length);
      return [...ids.slice(0, at), id, ...ids.slice(at)];
    };

    const full = (rows: ReadonlyArray<Row>) =>
      rows.filter((row) => row.kind !== "root").length >= MAX_BOOKMARKS;

    const insert = Effect.fnUntraced(function* (input: {
      readonly parent: BookmarkId;
      readonly index: number | undefined;
      readonly bookmark: NewBookmark;
      readonly addedBy: BookmarkMaker;
      readonly ownerBot: BotId | null;
    }) {
      const { children } = yield* tree;
      const id = BookmarkId.make(yield* ids.make("bookmark"));
      const at = timeText(yield* DateTime.now);
      const { bookmark } = input;
      const url = bookmark._tag === "link" ? bookmark.url : null;
      const botId = input.addedBy._tag === "bot" ? input.addedBy.botId : null;
      const siblings = children(input.parent).map((row) => row.id);
      yield* sql`
        INSERT INTO bookmarks (
          id, parent_id, position, kind, title, url, added_by, added_by_bot, owner_bot,
          created_at, updated_at
        ) VALUES (
          ${id}, ${input.parent}, ${siblings.length}, ${bookmark._tag}, ${bookmark.title}, ${url},
          ${input.addedBy._tag}, ${botId}, ${input.ownerBot}, ${at}, ${at}
        )
      `.pipe(Effect.orDie);
      yield* order(input.parent, inserted(siblings, id, input.index));
      return id;
    });

    /** The bookmark `id` as clients read it, once its change is in. */
    const read = Effect.fnUntraced(function* (id: BookmarkId) {
      const { byId } = yield* tree;
      const row = byId.get(id);
      const bookmark = row === undefined ? null : toBookmark(row);
      if (bookmark === null) return yield* Effect.die(`The bookmark ${id} is not there`);
      return bookmark;
    });

    const add = Effect.fn("Bookmarks.add")(function* (input: {
      readonly commandId: CommandId;
      readonly parent: BookmarkId;
      readonly index?: number;
      readonly bookmark: NewBookmark;
    }) {
      const added = yield* receipts.once({
        commandId: input.commandId,
        method: "bookmark.add",
        payload: input,
        result: Bookmark,
        apply: Effect.gen(function* () {
          const { rows, byId } = yield* tree;
          yield* requireFolder(byId, input.parent);
          if (full(rows)) return yield* new Conflict({ reason: "bookmarks-full" });
          const id = yield* insert({
            parent: input.parent,
            index: input.index,
            bookmark: input.bookmark,
            addedBy: { _tag: "person" },
            ownerBot: null,
          });
          return yield* read(id);
        }),
      });
      yield* publish;
      return added;
    });

    const edit = Effect.fn("Bookmarks.edit")(function* (input: {
      readonly commandId: CommandId;
      readonly bookmarkId: BookmarkId;
      readonly title: string;
      readonly url?: string;
    }) {
      const edited = yield* receipts.once({
        commandId: input.commandId,
        method: "bookmark.edit",
        payload: input,
        result: Bookmark,
        apply: Effect.gen(function* () {
          const { byId } = yield* tree;
          const row = yield* require(byId, input.bookmarkId);
          const asFolder = row.kind === "folder";
          if (
            row.kind === "root" ||
            (asFolder && (input.url !== undefined || !isFolderTitle(input.title)))
          ) {
            return yield* new Invalid({ reason: "bookmark" });
          }
          const at = timeText(yield* DateTime.now);
          yield* sql`
            UPDATE bookmarks SET title = ${input.title}, url = ${input.url ?? row.url},
              updated_at = ${at}
            WHERE id = ${row.id}
          `.pipe(Effect.orDie);
          return yield* read(row.id);
        }),
      });
      yield* publish;
      return edited;
    });

    const move = Effect.fn("Bookmarks.move")(function* (input: {
      readonly commandId: CommandId;
      readonly bookmarkId: BookmarkId;
      readonly parent: BookmarkId;
      readonly index: number;
    }) {
      yield* receipts.once({
        commandId: input.commandId,
        method: "bookmark.move",
        payload: input,
        result: Schema.Void,
        apply: Effect.gen(function* () {
          const { byId, children, within } = yield* tree;
          const row = yield* require(byId, input.bookmarkId);
          yield* requireFolder(byId, input.parent);
          // A root stays where it is, and a folder never goes into itself.
          if (row.kind === "root" || within(input.parent, row.id)) {
            return yield* new Invalid({ reason: "bookmark" });
          }
          const from = row.parent_id;
          const others = children(input.parent)
            .map((each) => each.id)
            .filter((id) => id !== row.id);
          yield* order(input.parent, inserted(others, row.id, input.index));
          if (from !== null && from !== input.parent) {
            yield* order(
              from,
              children(from)
                .map((each) => each.id)
                .filter((id) => id !== row.id),
            );
          }
        }),
      });
      yield* publish;
    });

    const remove = Effect.fn("Bookmarks.remove")(function* (input: {
      readonly commandId: CommandId;
      readonly bookmarkId: BookmarkId;
    }) {
      yield* receipts.once({
        commandId: input.commandId,
        method: "bookmark.delete",
        payload: input,
        result: Schema.Void,
        apply: Effect.gen(function* () {
          const { byId, children } = yield* tree;
          const row = yield* require(byId, input.bookmarkId);
          if (row.kind === "root" || row.parent_id === null) {
            return yield* new Invalid({ reason: "bookmark" });
          }
          // What a folder holds goes with it (`ON DELETE CASCADE`).
          yield* sql`DELETE FROM bookmarks WHERE id = ${row.id}`.pipe(Effect.orDie);
          yield* order(
            row.parent_id,
            children(row.parent_id)
              .map((each) => each.id)
              .filter((id) => id !== row.id),
          );
        }),
      });
      yield* publish;
    });

    const addFromBot = Effect.fn("Bookmarks.addFromBot")(function* (input: {
      readonly commandId: CommandId;
      readonly botId: BotId;
      readonly folderTitle: string;
      readonly title: string;
      readonly url: string;
    }) {
      const added = yield* receipts.once({
        commandId: input.commandId,
        method: "browser_bookmarks",
        payload: input,
        result: Bookmark,
        apply: Effect.gen(function* () {
          const { rows } = yield* tree;
          const own = rows.find((row) => row.owner_bot === input.botId);
          // The bot's folder counts too, the first time it is made.
          const kept = rows.filter((row) => row.kind !== "root").length;
          if (kept + (own === undefined ? 2 : 1) > MAX_BOOKMARKS) {
            return yield* new Conflict({ reason: "bookmarks-full" });
          }
          const maker = { _tag: "bot", botId: input.botId } as const;
          const folder =
            own?.id ??
            (yield* insert({
              parent: OTHER_BOOKMARKS,
              index: undefined,
              bookmark: { _tag: "folder", title: input.folderTitle },
              addedBy: maker,
              ownerBot: input.botId,
            }));
          const id = yield* insert({
            parent: folder,
            index: undefined,
            bookmark: { _tag: "link", title: input.title, url: input.url },
            addedBy: maker,
            ownerBot: null,
          });
          return yield* read(id);
        }),
      });
      yield* publish;
      return added;
    });

    return Bookmarks.of({
      library: SubscriptionRef.get(current),
      changes: SubscriptionRef.changes(current),
      add,
      edit,
      move,
      remove,
      addFromBot,
      botRemoved: publish,
    });
  }),
);
