// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  BookmarkUrl,
  type CommandId,
  Conflict,
  MAX_READING_LIST,
  NotFound,
  ReadingList as ReadingListData,
  ReadingListEntry,
  ReadingListEntryId,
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
  id: ReadingListEntryId,
  url: BookmarkUrl,
  title: Schema.String,
  added_at: Time,
  read_at: Schema.NullOr(Time),
});
type Row = typeof Row.Type;

const toEntry = (row: Row): ReadingListEntry => ({
  id: row.id,
  url: row.url,
  title: row.title,
  addedAt: row.added_at,
  readAt: row.read_at,
});

/**
 * The reading list (decision 0159), which every paired client shows and
 * changes. Only the person's clients reach it: no bot tool does.
 */
export class ReadingList extends Context.Service<
  ReadingList,
  {
    /** The list now, then again after each change has committed. */
    readonly changes: Stream.Stream<ReadingListData>;
    readonly add: (input: {
      readonly commandId: CommandId;
      readonly url: string;
      readonly title: string;
    }) => Effect.Effect<ReadingListEntry, Conflict>;
    readonly mark: (input: {
      readonly commandId: CommandId;
      readonly entryId: ReadingListEntryId;
      readonly read: boolean;
    }) => Effect.Effect<void, NotFound | Conflict>;
    readonly remove: (input: {
      readonly commandId: CommandId;
      readonly entryId: ReadingListEntryId;
    }) => Effect.Effect<void, NotFound | Conflict>;
  }
>()("@j3-bots/server/readingList/ReadingList") {}

export const layer = Layer.effect(
  ReadingList,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const receipts = yield* CommandReceipts;
    const ids = yield* Ids;

    const listRows = SqlSchema.findAll({
      Request: Schema.Void,
      Result: Row,
      execute: () => sql`
        SELECT id, url, title, added_at, read_at FROM reading_list ORDER BY added_at DESC, id
      `,
    });
    const rowsNow = listRows(undefined).pipe(Effect.orDie);
    const listOf = (rows: ReadonlyArray<Row>): ReadingListData => ({
      entries: rows.map(toEntry),
    });

    const current = yield* SubscriptionRef.make(listOf(yield* rowsNow));
    /** Tells subscribers the list as committed now; serialized, so the last read wins. */
    const publish = SubscriptionRef.updateEffect(current, () => Effect.map(rowsNow, listOf));

    const require = Effect.fnUntraced(function* (id: ReadingListEntryId) {
      const rows = yield* rowsNow;
      const row = rows.find((each) => each.id === id);
      if (row === undefined) return yield* new NotFound({ resource: "reading-list-entry" });
      return row;
    });

    const add = Effect.fn("ReadingList.add")(function* (input: {
      readonly commandId: CommandId;
      readonly url: string;
      readonly title: string;
    }) {
      const added = yield* receipts.once({
        commandId: input.commandId,
        method: "readingList.add",
        payload: input,
        result: ReadingListEntry,
        apply: Effect.gen(function* () {
          const rows = yield* rowsNow;
          const at = timeText(yield* DateTime.now);
          const there = rows.find((row) => row.url === input.url);
          if (there === undefined && rows.length >= MAX_READING_LIST) {
            return yield* new Conflict({ reason: "reading-list-full" });
          }
          // A page already on the list is that one: to read again, first again.
          const id = there?.id ?? ReadingListEntryId.make(yield* ids.make("reading"));
          yield* sql`
            INSERT INTO reading_list (id, url, title, added_at, read_at)
            VALUES (${id}, ${input.url}, ${input.title}, ${at}, NULL)
            ON CONFLICT (url) DO UPDATE SET
              title = excluded.title, added_at = excluded.added_at, read_at = NULL
          `.pipe(Effect.orDie);
          return toEntry(yield* require(id).pipe(Effect.orDie));
        }),
      });
      yield* publish;
      return added;
    });

    const mark = Effect.fn("ReadingList.mark")(function* (input: {
      readonly commandId: CommandId;
      readonly entryId: ReadingListEntryId;
      readonly read: boolean;
    }) {
      yield* receipts.once({
        commandId: input.commandId,
        method: "readingList.mark",
        payload: input,
        result: Schema.Void,
        apply: Effect.gen(function* () {
          const row = yield* require(input.entryId);
          // Read already, it keeps when it was read.
          if (input.read === (row.read_at !== null)) return;
          const at = input.read ? timeText(yield* DateTime.now) : null;
          yield* sql`UPDATE reading_list SET read_at = ${at} WHERE id = ${row.id}`.pipe(
            Effect.orDie,
          );
        }),
      });
      yield* publish;
    });

    const remove = Effect.fn("ReadingList.remove")(function* (input: {
      readonly commandId: CommandId;
      readonly entryId: ReadingListEntryId;
    }) {
      yield* receipts.once({
        commandId: input.commandId,
        method: "readingList.delete",
        payload: input,
        result: Schema.Void,
        apply: Effect.gen(function* () {
          const row = yield* require(input.entryId);
          yield* sql`DELETE FROM reading_list WHERE id = ${row.id}`.pipe(Effect.orDie);
        }),
      });
      yield* publish;
    });

    return ReadingList.of({
      changes: SubscriptionRef.changes(current),
      add,
      mark,
      remove,
    });
  }),
);
