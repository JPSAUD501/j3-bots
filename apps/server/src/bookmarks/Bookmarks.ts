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
import { transactional } from "../persistence/transaction.ts";
import type { LibraryChange, PlanKey } from "./linkedPlan.ts";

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
    /**
     * Brings a linked browser's bookmarks in (decision 0159), in one
     * transaction: `plan` reads the library as it is, and gives the changes
     * to make, in order, and what to do in the same transaction once they
     * are made (`whenMade`), with the bookmarks made by their key. A bookmark the library
     * has no room for is not made, and neither is what goes in it; a change
     * to one that is not there is passed over. The clients are told once,
     * when anything changed.
     */
    readonly linked: <A, R>(
      plan: (library: BookmarkLibrary) => Effect.Effect<
        {
          readonly changes: ReadonlyArray<LibraryChange>;
          readonly whenMade: (made: ReadonlyMap<PlanKey, BookmarkId>) => Effect.Effect<A, never, R>;
        },
        never,
        R
      >,
    ) => Effect.Effect<A, never, R>;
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

    /** The rows as a text that changes with anything a client sees. */
    const fingerprint = (rows: ReadonlyArray<Row>) =>
      rows.map((row) => `${row.id} ${row.parent_id} ${row.title} ${row.url}`).join("\n");

    const linked = <A, R>(
      plan: (library: BookmarkLibrary) => Effect.Effect<
        {
          readonly changes: ReadonlyArray<LibraryChange>;
          readonly whenMade: (made: ReadonlyMap<PlanKey, BookmarkId>) => Effect.Effect<A, never, R>;
        },
        never,
        R
      >,
    ): Effect.Effect<A, never, R> =>
      Effect.gen(function* () {
        const { result, changed } = yield* transactional(sql)(
          Effect.gen(function* () {
            const rows = yield* rowsNow;
            const { changes, whenMade } = yield* plan(libraryOf(rows));
            const kind = new Map<BookmarkId, Row["kind"]>(rows.map((row) => [row.id, row.kind]));
            const parentOf = new Map<BookmarkId, BookmarkId | null>(
              rows.map((row) => [row.id, row.parent_id]),
            );
            const last = new Map<BookmarkId, number>();
            const positions = yield* SqlSchema.findAll({
              Request: Schema.Void,
              Result: Schema.Struct({ id: BookmarkId, position: Schema.Number }),
              execute: () => sql`SELECT id, position FROM bookmarks`,
            })(undefined).pipe(Effect.orDie);
            const positionOf = new Map(positions.map((row) => [row.id, row.position]));
            for (const row of rows) {
              if (row.parent_id === null) continue;
              const at = positionOf.get(row.id) ?? 0;
              last.set(row.parent_id, Math.max(last.get(row.parent_id) ?? -1, at));
            }
            let count = rows.filter((row) => row.kind !== "root").length;
            const made = new Map<PlanKey, BookmarkId>();
            const idOf = (key: PlanKey): BookmarkId | undefined => {
              const found = made.get(key);
              if (found !== undefined) return found;
              const id = BookmarkId.make(key);
              return kind.has(id) ? id : undefined;
            };
            /** Whether `id` is `ancestor` or lies under it, as the changes so far left the tree. */
            const within = (id: BookmarkId, ancestor: BookmarkId) => {
              for (
                let at: BookmarkId | null | undefined = id;
                at !== null && at !== undefined;
                at = parentOf.get(at)
              )
                if (at === ancestor) return true;
              return false;
            };
            const at = timeText(yield* DateTime.now);
            for (const change of changes) {
              switch (change._tag) {
                case "add": {
                  const parent = idOf(change.parent);
                  if (parent === undefined || kind.get(parent) === "link") break;
                  if (count >= MAX_BOOKMARKS) break;
                  if (change.url === null && !isFolderTitle(change.title)) break;
                  const id = BookmarkId.make(yield* ids.make("bookmark"));
                  const position = (last.get(parent) ?? -1) + 1;
                  const added = change.url === null ? "folder" : "link";
                  yield* sql`
                    INSERT INTO bookmarks (
                      id, parent_id, position, kind, title, url, added_by, created_at, updated_at
                    ) VALUES (
                      ${id}, ${parent}, ${position}, ${added}, ${change.title}, ${change.url},
                      'person', ${at}, ${at}
                    )
                  `.pipe(Effect.orDie);
                  last.set(parent, position);
                  kind.set(id, added);
                  parentOf.set(id, parent);
                  made.set(change.key, id);
                  count += 1;
                  break;
                }
                case "edit": {
                  const known = kind.get(change.id);
                  if (known === undefined || known === "root") break;
                  if (known === "folder" && (change.url !== null || !isFolderTitle(change.title)))
                    break;
                  if (known === "link" && change.url === null) break;
                  yield* sql`
                    UPDATE bookmarks SET title = ${change.title}, url = ${change.url},
                      updated_at = ${at}
                    WHERE id = ${change.id}
                  `.pipe(Effect.orDie);
                  break;
                }
                case "arrange": {
                  const parent = idOf(change.parent);
                  if (parent === undefined || kind.get(parent) === "link") break;
                  const children = change.children.flatMap((key) => {
                    const id = idOf(key);
                    // A root stays where it is, and a folder never goes into itself.
                    return id === undefined || kind.get(id) === "root" || within(parent, id)
                      ? []
                      : [id];
                  });
                  yield* order(parent, children);
                  for (const id of children) parentOf.set(id, parent);
                  last.set(parent, Math.max(last.get(parent) ?? -1, children.length - 1));
                  break;
                }
                case "remove": {
                  const known = kind.get(change.id);
                  if (known === undefined || known === "root") break;
                  // What a folder holds goes with it (`ON DELETE CASCADE`).
                  yield* sql`DELETE FROM bookmarks WHERE id = ${change.id}`.pipe(Effect.orDie);
                  for (const id of kind.keys()) if (within(id, change.id)) kind.delete(id);
                  break;
                }
              }
            }
            const result = yield* whenMade(made);
            const after = yield* rowsNow;
            return { result, changed: fingerprint(after) !== fingerprint(rows) };
          }),
        );
        if (changed) yield* publish;
        return result;
      });

    return Bookmarks.of({
      linked,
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
