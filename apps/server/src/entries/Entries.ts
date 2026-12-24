// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  BotId,
  type CommandId,
  DeviceId,
  MessageVia,
  type Reaction,
  ReactionEmoji,
  type Reactor,
  Entry,
  EntryId,
  EntryKind,
  EntryOrder,
  type EntryStanding,
  entryStanding,
  type EntryTarget,
  type Conflict,
  NotFound,
  RoomId,
  type Sequence,
} from "@j3-bots/contracts";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { CommandReceipts } from "../commands/CommandReceipts.ts";
import { Ids } from "../Ids.ts";
import { ChangeLog, type ChangeScope, scopeKey } from "../persistence/ChangeLog.ts";
import { Flag, Time, timeText } from "../persistence/columns.ts";
import { transactional } from "../persistence/transaction.ts";
import { Presence } from "../presence/Presence.ts";
import { failureTag } from "../logs/failureTag.ts";
import * as CaughtErrors from "../telemetry/CaughtErrors.ts";
import { PhoneDeliveries } from "../phone/PhoneDeliveries.ts";

/**
 * Where the person sent a message from (decision 0152): the place in J3 Bots,
 * and the paired device, which only the server decides. Each is null when
 * nothing says it: a client that predates it names no place, Telegram is no
 * device of the person's, and a message from before either has neither. The
 * bot alone reads it; no client is sent it.
 */
export interface SentFrom {
  readonly via: MessageVia | null;
  readonly device: DeviceId | null;
}

const SentFromRow = Schema.Struct({
  sent_via: Schema.NullOr(MessageVia),
  sent_device_id: Schema.NullOr(DeviceId),
});

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** An entry before it is written: the server gives it its id, its place and its time. */
export type EntryDraft = DistributiveOmit<Entry, "id" | "order" | "createdAt">;

/** How many entries a subscription's snapshot holds. */
export const SNAPSHOT_SIZE = 100;

/**
 * About how much a frame sent to a client may hold, in characters of the
 * entries' stored bodies, which are already JSON: a page of entries stops
 * once it is past this, and a replay that would be is answered with a
 * snapshot instead. An entry is a few kilobytes, a visual up to half a
 * megabyte of page, so a hundred entries could otherwise reach hundreds of
 * megabytes. A page always holds at least one entry, so it goes over by less
 * than one entry.
 */
export const FRAME_BUDGET = 8 * 1024 * 1024;

/** The total size of some entries' stored bodies. */
const SizeRows = Schema.Array(Schema.Struct({ size: Schema.Number }));

/**
 * The fields `body_json` does not hold: the row's own columns, and a
 * message's reactions, which are rows of their own (`reactions`) so that
 * writing a message again, as its delivery changes, never takes one back.
 */
const NOT_IN_BODY = new Set(["_tag", "id", "order", "author", "createdAt", "reactions"]);

const EntryJson = Schema.toCodecJson(Entry);
const decodeEntry = Schema.decodeUnknownEffect(EntryJson);
const encodeEntry = Schema.encodeEffect(EntryJson);
const Body = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown));

const EntryRow = Schema.Struct({
  id: EntryId,
  position: EntryOrder,
  kind: Schema.String,
  author_kind: Schema.Literals(["operator", "bot", "system"]),
  author_bot_id: Schema.NullOr(BotId),
  body_json: Body,
  created_at: Time,
});

const LocatedRow = Schema.Struct({
  ...EntryRow.fields,
  conversation_bot_id: Schema.NullOr(BotId),
  room_id: Schema.NullOr(RoomId),
  telegram_bot_id: Schema.NullOr(BotId),
});

const ENTRY_COLUMNS = `id, position, kind, author_kind, author_bot_id, body_json, created_at`;

const ReactionRow = Schema.Struct({
  entry_id: EntryId,
  reactor_kind: Schema.Literals(["operator", "bot"]),
  reactor_bot_id: Schema.NullOr(BotId),
  emoji: ReactionEmoji,
});

/** How many entries' reactions one query reads: well under SQLite's limit on parameters. */
const REACTIONS_CHUNK = 500;

/**
 * Where each kind of target keeps its read mark, the column of its entries,
 * and the index of those that are not a bot's work (migration 0120).
 */
const SUMMARY_SOURCES = {
  conversation: {
    table: "conversations",
    key: "bot_id",
    column: "conversation_bot_id",
    shown: "entries_conversation_shown",
  },
  telegram: {
    table: "telegram_conversations",
    key: "bot_id",
    column: "telegram_bot_id",
    shown: "entries_telegram_shown",
  },
  room: { table: "rooms", key: "id", column: "room_id", shown: "entries_room_shown" },
} as const satisfies Record<
  EntryTarget["_tag"],
  { table: string; key: string; column: string; shown: string }
>;

/** The kinds of entry with one of these standings (`entryStanding`). */
const kindsStanding = (...standings: ReadonlyArray<EntryStanding>) =>
  EntryKind.literals.filter((kind) => standings.includes(entryStanding(kind)));

/** What places a conversation or room in the roster. */
const PLACING_KINDS = kindsStanding("message", "call");

/** What makes one unread, when a bot or J3 Bots wrote it. */
const UNREAD_KINDS = kindsStanding("message", "record");

/**
 * Everything but a bot's work: what its row there previews. Written out rather
 * than bound, as SQLite matches a query with a partial index only by the text
 * of its filter (migration 0120).
 */
const SHOWN = `kind NOT IN (${kindsStanding("work")
  .map((kind) => `'${kind}'`)
  .join(", ")})`;

const SummaryRow = Schema.Struct({
  target_id: Schema.String,
  last_id: Schema.NullOr(EntryId),
  last_message_at: Schema.NullOr(Time),
  asked_at: Schema.NullOr(Time),
  unread: Flag,
});

const toEntry = Effect.fn("Entries.toEntry")(function* (
  row: typeof EntryRow.Type,
  reactions: ReadonlyArray<Reaction>,
) {
  const author =
    row.author_kind === "bot" && row.author_bot_id !== null
      ? { _tag: "bot", botId: row.author_bot_id }
      : { _tag: row.author_kind };
  return yield* decodeEntry({
    ...row.body_json,
    _tag: row.kind,
    id: row.id,
    order: row.position,
    author,
    createdAt: DateTime.formatIso(row.created_at),
    ...(row.kind === "message" ? { reactions } : {}),
  });
}, Effect.orDie);

/** The later of two moments, either of which may not have come. */
export const laterOf = (a: DateTime.Utc | null, b: DateTime.Utc | null): DateTime.Utc | null =>
  a === null || b === null ? (a ?? b) : DateTime.max(a, b);

/** What an update of an entry tells the operator, beside what the entry shows. */
interface UpdateOptions {
  /**
   * The operator hears of it as of a new entry, when it is one that notifies
   * as it stands now.
   */
  readonly notify: boolean;
  /** It asks the operator something from now on, as a new card would, and so places its row. */
  readonly asks: boolean;
}

/** What the roster needs to know about a conversation or room. */
export interface TargetSummary {
  /** The latest entry other than a bot's work, which never stands for its conversation. */
  readonly last: Option.Option<Entry>;
  /**
   * When the latest message was sent, or a routine's run there last asked for
   * the operator's yes, which places the target in the roster.
   */
  readonly lastMessageAt: DateTime.Utc | null;
  /**
   * Whether a bot or J3 Bots wrote something after the operator's read mark
   * that makes the target unread (`entryStanding`).
   */
  readonly unread: boolean;
}

export type EntryFrame =
  | {
      readonly _tag: "snapshot";
      readonly sequence: Sequence;
      readonly entries: ReadonlyArray<Entry>;
      readonly hasOlder: boolean;
    }
  | {
      readonly _tag: "changed";
      readonly sequence: Sequence;
      readonly upsert: ReadonlyArray<Entry>;
    };

const scopeOf = (
  target: EntryTarget,
): Extract<ChangeScope, { readonly _tag: EntryTarget["_tag"] }> => target;

/**
 * Entries of conversations and rooms. An entry is appended with the next place
 * in its target and keeps it: it can change (a card is answered), never move or
 * disappear on its own. Every write records a change in the same transaction,
 * which is what subscriptions follow, and an append writes the phone
 * notifications its notification makes.
 */
export class Entries extends Context.Service<
  Entries,
  {
    /**
     * Appends in the caller's transaction, or in its own. `sentFrom` goes
     * only with a message of the person's.
     */
    readonly append: (input: {
      readonly target: EntryTarget;
      readonly entry: EntryDraft;
      readonly commandId?: CommandId;
      readonly sentFrom?: SentFrom;
    }) => Effect.Effect<Entry>;
    /** Where the person sent a message from; nothing said for any other entry, or one unknown. */
    readonly sentFrom: (id: EntryId) => Effect.Effect<SentFrom>;
    /**
     * Replaces an entry's content. Its target, place and kind stay; the
     * database refuses otherwise.
     */
    readonly update: (entry: Entry, options?: UpdateOptions) => Effect.Effect<void>;
    /**
     * Sets `by`'s reaction on a message of `target`, replacing the one it had
     * there, or takes it off (`null`), in the caller's transaction. Answers
     * whether anything changed; a change is recorded for the message, so its
     * subscribers receive it again with its reactions. A replaced reaction
     * keeps its place among the others.
     */
    readonly react: (input: {
      readonly target: EntryTarget;
      readonly entryId: EntryId;
      readonly by: Reactor;
      readonly emoji: ReactionEmoji | null;
    }) => Effect.Effect<boolean>;
    readonly find: (
      id: EntryId,
    ) => Effect.Effect<Option.Option<{ readonly target: EntryTarget; readonly entry: Entry }>>;
    /** Entries before `before`, oldest first. */
    readonly history: (input: {
      readonly target: EntryTarget;
      readonly before: EntryOrder;
      readonly limit: number;
    }) => Effect.Effect<
      { readonly entries: ReadonlyArray<Entry>; readonly hasOlder: boolean },
      NotFound
    >;
    /** The latest `limit` entries of a target, oldest first. */
    readonly latest: (target: EntryTarget, limit: number) => Effect.Effect<ReadonlyArray<Entry>>;
    /** Every entry of one kind in a target, oldest first. */
    readonly ofKind: <K extends Entry["_tag"]>(
      target: EntryTarget,
      kind: K,
    ) => Effect.Effect<ReadonlyArray<Extract<Entry, { readonly _tag: K }>>>;
    /**
     * The cards of `kinds` in a target still waiting for an answer (a status
     * of `pending`), oldest first.
     */
    readonly pending: <K extends Entry["_tag"]>(
      target: EntryTarget,
      kinds: ReadonlyArray<K>,
    ) => Effect.Effect<ReadonlyArray<Extract<Entry, { readonly _tag: K }>>>;
    /**
     * Moves the operator's read mark forward to `through`. A move takes what
     * the phones show of the conversation or room up to there back
     * (`PhoneDeliveries.dismiss`).
     */
    readonly markRead: (target: EntryTarget, through: EntryOrder) => Effect.Effect<void, NotFound>;
    /**
     * Moves the operator's read mark back to just before the last entry a bot
     * or J3 Bots wrote of those that make a target unread, so this one is
     * unread; a target with none stays as it is.
     */
    readonly markUnread: (input: {
      readonly commandId: CommandId;
      readonly target: EntryTarget;
    }) => Effect.Effect<void, NotFound | Conflict>;
    /**
     * What the roster needs of each target, in the order given, read in a
     * few queries however many targets there are. A target that does not
     * exist has no last entry and nothing unread.
     */
    readonly summaries: (
      targets: ReadonlyArray<EntryTarget>,
    ) => Effect.Effect<ReadonlyArray<TargetSummary>>;
    /**
     * The latest entries, then every change after them. With `after`, only the
     * changes after that sequence, when they can all still be told; a snapshot
     * otherwise. Fails with `NotFound` once the target is gone.
     */
    readonly subscribe: (
      target: EntryTarget,
      after: Sequence | null,
    ) => Stream.Stream<EntryFrame, NotFound>;
  }
>()("@j3-bots/server/entries/Entries") {}

export const layer = Layer.effect(
  Entries,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const changes = yield* ChangeLog;
    const presence = yield* Presence;
    const phones = yield* PhoneDeliveries;
    const ids = yield* Ids;
    const receipts = yield* CommandReceipts;
    const transaction = transactional(sql);

    const targetColumn = (target: EntryTarget) => {
      switch (target._tag) {
        case "conversation":
          return sql`conversation_bot_id = ${target.botId}`;
        case "telegram":
          return sql`telegram_bot_id = ${target.botId}`;
        case "room":
          return sql`room_id = ${target.roomId}`;
      }
    };

    /** The table that keeps a target's read mark, and its row's key. */
    const markOf = (target: EntryTarget) => {
      switch (target._tag) {
        case "conversation":
          return { table: sql`conversations`, row: sql`bot_id = ${target.botId}` };
        case "telegram":
          return { table: sql`telegram_conversations`, row: sql`bot_id = ${target.botId}` };
        case "room":
          return { table: sql`rooms`, row: sql`id = ${target.roomId}` };
      }
    };

    /** What a read mark's move tells live subscribers changed: the bot's row, or the room's. */
    const markScope = (target: EntryTarget): ChangeScope =>
      target._tag === "room"
        ? { _tag: "room", roomId: target.roomId }
        : { _tag: "bot", botId: target.botId };

    /**
     * The entries that make a target unread: what a bot or J3 Bots wrote,
     * except a bot's work, which never calls for the operator, and its time on
     * their screen, which they saw. The roster previews every one of them, so a
     * read through the preview passes them all.
     */
    const counted = sql`author_kind <> 'operator' AND ${sql.in("kind", UNREAD_KINDS)}`;

    const exists = Effect.fn("Entries.exists")(function* (target: EntryTarget) {
      const { table, row } = markOf(target);
      const rows = yield* sql`SELECT 1 FROM ${table} WHERE ${row}`;
      return rows.length > 0;
    }, Effect.orDie);

    const requireTarget = Effect.fn("Entries.requireTarget")(function* (target: EntryTarget) {
      if (!(yield* exists(target))) {
        return yield* new NotFound({ resource: target._tag === "room" ? "room" : "bot" });
      }
    });

    /** The reactions on each of these entries, in the order each reactor first reacted. */
    const reactionsOf = Effect.fn("Entries.reactionsOf")(function* (ids: ReadonlyArray<EntryId>) {
      const found = new Map<EntryId, Array<Reaction>>();
      for (let start = 0; start < ids.length; start += REACTIONS_CHUNK) {
        const rows = yield* sql`
          SELECT entry_id, reactor_kind, reactor_bot_id, emoji FROM reactions
          WHERE ${sql.in("entry_id", ids.slice(start, start + REACTIONS_CHUNK))}
          ORDER BY reacted_at, rowid
        `;
        for (const row of yield* Schema.decodeUnknownEffect(Schema.Array(ReactionRow))(rows)) {
          const reaction: Reaction = {
            emoji: row.emoji,
            by:
              row.reactor_kind === "bot" && row.reactor_bot_id !== null
                ? { _tag: "bot", botId: row.reactor_bot_id }
                : { _tag: "operator" },
          };
          const list = found.get(row.entry_id);
          if (list === undefined) found.set(row.entry_id, [reaction]);
          else list.push(reaction);
        }
      }
      return found;
    }, Effect.orDie);

    /** Rows as entries, each message with its reactions. */
    const toEntries = Effect.fn("Entries.toEntries")(function* (
      rows: ReadonlyArray<typeof EntryRow.Type>,
    ) {
      const reactions = yield* reactionsOf(
        rows.flatMap((row) => (row.kind === "message" ? [row.id] : [])),
      );
      return yield* Effect.forEach(rows, (row) => toEntry(row, reactions.get(row.id) ?? []));
    });

    const rowsOf = SqlSchema.findAll({
      Request: Schema.Struct({ ids: Schema.Array(EntryId) }),
      Result: EntryRow,
      execute: ({ ids }) =>
        sql`SELECT ${sql.literal(ENTRY_COLUMNS)} FROM entries WHERE ${sql.in("id", ids)} ORDER BY position`,
    });

    /**
     * The newest entries of `target` before `before`, oldest first: at most
     * `limit`, and, given a `budget`, no more than reach it (at least one).
     */
    const newest = Effect.fn("Entries.newest")(function* (
      target: EntryTarget,
      before: EntryOrder | null,
      limit: number,
      budget: number | null,
    ) {
      const older = before === null ? sql`` : sql`AND position < ${before}`;
      const rows =
        budget === null
          ? yield* sql`
              SELECT ${sql.literal(ENTRY_COLUMNS)} FROM entries
              WHERE ${targetColumn(target)} ${older}
              ORDER BY position DESC
              LIMIT ${limit + 1}
            `
          : // Each row with the size of the newer ones before it: a row is
            // kept while they are still under the budget.
            yield* sql`
              SELECT ${sql.literal(ENTRY_COLUMNS)} FROM (
                SELECT ${sql.literal(ENTRY_COLUMNS)},
                  SUM(length(body_json)) OVER (ORDER BY position DESC) - length(body_json) AS newer
                FROM entries
                WHERE ${targetColumn(target)} ${older}
                ORDER BY position DESC
                LIMIT ${limit + 1}
              )
              WHERE newer < ${budget}
              ORDER BY position DESC
            `;
      const decoded = yield* Schema.decodeUnknownEffect(Schema.Array(EntryRow))(rows);
      const kept = decoded.slice(0, limit);
      const entries = yield* toEntries(kept.toReversed());
      const oldest = kept.at(-1);
      if (budget === null || decoded.length > limit || oldest === undefined) {
        return { entries, hasOlder: decoded.length > limit };
      }
      // Cut by the budget, or the last of them: whether any is older.
      const beyond = yield* sql`
        SELECT 1 FROM entries
        WHERE ${targetColumn(target)} AND position < ${oldest.position}
        LIMIT 1
      `;
      return { entries, hasOlder: beyond.length > 0 };
    }, Effect.orDie);

    const encodeBody = Schema.encodeEffect(Body);

    /** The kind-specific fields, as `body_json` stores them. */
    const bodyOf = Effect.fn("Entries.bodyOf")(function* (entry: Entry) {
      const encoded = yield* encodeEntry(entry);
      if (typeof encoded !== "object" || encoded === null || Array.isArray(encoded)) {
        return yield* Effect.die("An entry encodes to a JSON object");
      }
      return yield* encodeBody(
        Object.fromEntries(Object.entries(encoded).filter(([key]) => !NOT_IN_BODY.has(key))),
      );
    }, Effect.orDie);

    /**
     * Who hears of an entry is settled with it: a phone's notification is
     * written with it, and the devices with a socket open are told once it
     * commits. Never at the entry's cost: a failure to work out who hears of
     * it is logged and nobody is told; a failure to write its phones'
     * notifications is logged and they are rolled back, while the devices
     * with a socket open are still told.
     */
    const notify = (target: EntryTarget, entry: Entry) =>
      Effect.gen(function* () {
        // What is said in a bot's Telegram conversation, Telegram tells the
        // person of: each message notifies once, where it was said
        // (decision 0133).
        if (target._tag === "telegram") return;
        const told = yield* presence.recipients(target, entry);
        if (told === null) return;
        yield* sql.afterCommit(presence.tell(told));
        yield* transaction(phones.record(told));
      }).pipe(
        Effect.catchCauseIf(
          (cause) => !Cause.hasInterruptsOnly(cause),
          (cause) =>
            Effect.logError("The notification of an entry could not be handled").pipe(
              Effect.annotateLogs({ entryId: entry.id, failure: failureTag(cause) }),
              Effect.andThen(CaughtErrors.report(cause)),
            ),
        ),
      );

    const append = Effect.fn("Entries.append")(
      function* (input: {
        readonly target: EntryTarget;
        readonly entry: EntryDraft;
        readonly commandId?: CommandId;
        readonly sentFrom?: SentFrom;
      }) {
        const id = EntryId.make(yield* ids.make("entry"));
        const createdAt = yield* DateTime.now;
        const [next] = yield* sql<{ readonly next: number }>`
          SELECT COALESCE(MAX(position) + 1, 0) AS next FROM entries
          WHERE ${targetColumn(input.target)}
        `;
        const entry: Entry = {
          ...input.entry,
          id,
          order: EntryOrder.make(next?.next ?? 0),
          createdAt,
        };
        const at = timeText(createdAt);
        const author = entry.author;
        yield* sql`
          INSERT INTO entries (
            id, conversation_bot_id, room_id, telegram_bot_id, position, kind, author_kind,
            author_bot_id,
            command_id, body_json, sent_via, sent_device_id, created_at, updated_at
          ) VALUES (
            ${id},
            ${input.target._tag === "conversation" ? input.target.botId : null},
            ${input.target._tag === "room" ? input.target.roomId : null},
            ${input.target._tag === "telegram" ? input.target.botId : null},
            ${entry.order}, ${entry._tag}, ${author._tag},
            ${author._tag === "bot" ? author.botId : null},
            ${input.commandId ?? null}, ${yield* bodyOf(entry)},
            ${input.sentFrom?.via ?? null}, ${input.sentFrom?.device ?? null}, ${at}, ${at}
          )
        `;
        // A bot's first message, wherever it is: the operator has met it
        // (`docs/architecture/server.md`, First contact).
        if (author._tag === "bot" && entry._tag === "message") {
          yield* sql`
            UPDATE bots SET first_spoke_at = ${at}
            WHERE id = ${author.botId} AND first_spoke_at IS NULL
          `;
        }
        yield* changes.record(scopeOf(input.target), id);
        yield* notify(input.target, entry);
        return entry;
      },
      transaction,
      Effect.orDie,
    );

    const update = Effect.fn("Entries.update")(
      function* (entry: Entry, options: UpdateOptions = { notify: false, asks: false }) {
        const located = yield* findRow(entry.id);
        if (Option.isNone(located)) return yield* Effect.die("An updated entry exists");
        const at = timeText(yield* DateTime.now);
        yield* sql`
          UPDATE entries
          SET body_json = ${yield* bodyOf(entry)}, updated_at = ${at},
            asked_at = ${options.asks ? at : sql`asked_at`}
          WHERE id = ${entry.id}
        `;
        yield* changes.record(scopeOf(located.value.target), entry.id);
        if (options.notify) yield* notify(located.value.target, entry);
      },
      transaction,
      Effect.orDie,
    );

    const react = Effect.fn("Entries.react")(function* (input: {
      readonly target: EntryTarget;
      readonly entryId: EntryId;
      readonly by: Reactor;
      readonly emoji: ReactionEmoji | null;
    }) {
      const kind = input.by._tag;
      const botId = input.by._tag === "bot" ? input.by.botId : null;
      const reactor = sql`
        entry_id = ${input.entryId} AND reactor_kind = ${kind}
        AND IFNULL(reactor_bot_id, '') = ${botId ?? ""}
      `;
      const changed =
        input.emoji === null
          ? yield* sql`DELETE FROM reactions WHERE ${reactor} RETURNING 1 AS one`
          : yield* sql`
              INSERT INTO reactions (entry_id, reactor_kind, reactor_bot_id, emoji, reacted_at)
              VALUES (
                ${input.entryId}, ${kind}, ${botId}, ${input.emoji},
                ${timeText(yield* DateTime.now)}
              )
              ON CONFLICT (entry_id, reactor_kind, IFNULL(reactor_bot_id, ''))
              DO UPDATE SET emoji = excluded.emoji WHERE emoji <> excluded.emoji
              RETURNING 1 AS one
            `;
      if (changed.length === 0) return false;
      yield* changes.record(scopeOf(input.target), input.entryId);
      return true;
    }, Effect.orDie);

    const findRowQuery = SqlSchema.findOneOption({
      Request: EntryId,
      Result: LocatedRow,
      execute: (id) => sql`
        SELECT ${sql.literal(ENTRY_COLUMNS)}, conversation_bot_id, room_id, telegram_bot_id
        FROM entries WHERE id = ${id}
      `,
    });

    const findRow = Effect.fn("Entries.findRow")(function* (id: EntryId) {
      const row = yield* findRowQuery(id);
      if (Option.isNone(row)) return Option.none();
      const {
        conversation_bot_id: botId,
        room_id: roomId,
        telegram_bot_id: telegramOf,
      } = row.value;
      const target: EntryTarget | null =
        botId !== null
          ? { _tag: "conversation", botId }
          : roomId !== null
            ? { _tag: "room", roomId }
            : telegramOf !== null
              ? { _tag: "telegram", botId: telegramOf }
              : null;
      if (target === null) return yield* Effect.die("An entry has a target");
      const [entry] = yield* toEntries([row.value]);
      if (entry === undefined) return yield* Effect.die("A row reads as an entry");
      return Option.some({ target, entry });
    }, Effect.orDie);

    const history = Effect.fn("Entries.history")(function* (input: {
      readonly target: EntryTarget;
      readonly before: EntryOrder;
      readonly limit: number;
    }) {
      yield* requireTarget(input.target);
      return yield* newest(input.target, input.before, input.limit, FRAME_BUDGET);
    });

    const markRead = Effect.fn("Entries.markRead")(function* (
      target: EntryTarget,
      through: EntryOrder,
    ) {
      yield* requireTarget(target);
      const { table, row } = markOf(target);
      yield* transaction(
        Effect.gen(function* () {
          const moved = yield* sql`
            UPDATE ${table} SET read_through_order = ${through}
            WHERE ${row} AND (read_through_order IS NULL OR read_through_order < ${through})
            RETURNING read_through_order
          `;
          yield* changes.touch(markScope(target));
          // What a phone shows of it goes, wherever it was read (decision 0147).
          if (moved.length > 0 && target._tag !== "telegram") {
            yield* phones.dismiss(target, through);
          }
        }),
      ).pipe(Effect.orDie);
    });

    const markUnread = Effect.fn("Entries.markUnread")(function* (input: {
      readonly commandId: CommandId;
      readonly target: EntryTarget;
    }) {
      const { target } = input;
      // The last entry `summary` counts once the mark is before it. The mark
      // moves only back, and only from past it: a target never read, or
      // already unread there, or with no such entry (a comparison with null
      // is never true) stays as it is. Before the first entry, nothing is read.
      const last = sql`
        (SELECT MAX(position) FROM entries
         WHERE ${targetColumn(target)} AND ${counted})
      `;
      const moveBack = sql`
        SET read_through_order = CASE WHEN ${last} = 0 THEN NULL ELSE ${last} - 1 END
        WHERE read_through_order >= ${last}
      `;
      // Its receipt commits with the move: a retry of a command already
      // applied must not move the mark back again past a read made since.
      yield* receipts.once({
        commandId: input.commandId,
        method: "entries.markUnread",
        payload: input,
        result: Schema.Void,
        apply: Effect.gen(function* () {
          yield* requireTarget(target);
          const { table, row } = markOf(target);
          yield* sql`UPDATE ${table} ${moveBack} AND ${row}`.pipe(Effect.orDie);
          yield* changes.touch(markScope(target));
        }),
      });
    });

    const summaries = Effect.fn("Entries.summaries")(function* (
      targets: ReadonlyArray<EntryTarget>,
    ) {
      // Each target's last entry and message, and whether it is unread, a query
      // for each kind of target: each reads its target's newest entries from the
      // end of an index without its bots' work, however much of it came after.
      const found = new Map<string, typeof SummaryRow.Type>();
      for (const tag of ["conversation", "telegram", "room"] as const) {
        const ids = targets.flatMap((target) =>
          target._tag !== tag ? [] : [target._tag === "room" ? target.roomId : target.botId],
        );
        if (ids.length === 0) continue;
        const { table, key, column, shown } = SUMMARY_SOURCES[tag];
        const outer = sql.literal(`${table}.${key}`);
        const written = sql`
          FROM entries INDEXED BY ${sql.literal(shown)}
          WHERE ${sql.literal(column)} = ${outer} AND ${sql.literal(SHOWN)}
        `;
        // Only a routine's run asks later than its card was written, and the
        // card stands in a bot's conversation.
        const asked =
          tag === "conversation"
            ? sql`(SELECT MAX(asked_at) FROM entries
                   WHERE conversation_bot_id = ${outer} AND asked_at IS NOT NULL)`
            : sql`NULL`;
        const rows = yield* sql`
          SELECT ${outer} AS target_id,
            (SELECT id ${written} ORDER BY position DESC LIMIT 1) AS last_id,
            (SELECT created_at ${written} AND ${sql.in("kind", PLACING_KINDS)}
             ORDER BY position DESC LIMIT 1) AS last_message_at,
            ${asked} AS asked_at,
            EXISTS (
              SELECT 1 ${written} AND ${counted}
                AND position > COALESCE(${sql.literal(table)}.read_through_order, -1)
            ) AS unread
          FROM ${sql.literal(table)} WHERE ${sql.in(key, ids)}
        `;
        for (const row of yield* Schema.decodeUnknownEffect(Schema.Array(SummaryRow))(rows)) {
          found.set(`${tag}:${row.target_id}`, row);
        }
      }
      const lastIds = [...found.values()].flatMap((row) =>
        row.last_id === null ? [] : [row.last_id],
      );
      const lasts = new Map(
        (lastIds.length === 0 ? [] : yield* toEntries(yield* rowsOf({ ids: lastIds }))).map(
          (entry) => [entry.id, entry],
        ),
      );
      return targets.map((target): TargetSummary => {
        const row = found.get(
          `${target._tag}:${target._tag === "room" ? target.roomId : target.botId}`,
        );
        if (row === undefined) return { last: Option.none(), lastMessageAt: null, unread: false };
        return {
          last: Option.fromNullishOr(row.last_id === null ? undefined : lasts.get(row.last_id)),
          lastMessageAt: laterOf(row.last_message_at, row.asked_at),
          unread: row.unread,
        };
      });
    }, Effect.orDie);

    /** A snapshot and the sequence it is current at, read in one transaction. */
    const snapshot = Effect.fn("Entries.snapshot")(function* (target: EntryTarget) {
      return yield* transaction(
        Effect.gen(function* () {
          yield* requireTarget(target);
          const sequence = yield* changes.watermark;
          const { entries, hasOlder } = yield* newest(target, null, SNAPSHOT_SIZE, FRAME_BUDGET);
          return { _tag: "snapshot", sequence, entries, hasOlder } satisfies EntryFrame;
        }),
      );
    });

    /** What changed after `after`, or `None` when the subscriber must start over. */
    const changesSince = Effect.fn("Entries.changesSince")(function* (
      target: EntryTarget,
      after: Sequence,
    ) {
      return yield* transaction(
        Effect.gen(function* () {
          yield* requireTarget(target);
          const resume = yield* changes.since(scopeOf(target), after);
          if (resume._tag === "gap") return Option.none<EntryFrame>();
          const last = resume.changes.at(-1);
          if (last === undefined)
            return Option.some<EntryFrame>({
              _tag: "changed",
              sequence: after,
              upsert: [],
            });
          const ids = [...new Set(resume.changes.map((change) => EntryId.make(change.entityId)))];
          // Too much to send at once: the bounded snapshot instead.
          const sized = yield* sql`
            SELECT COALESCE(SUM(length(body_json)), 0) AS size FROM entries WHERE ${sql.in("id", ids)}
          `.pipe(Effect.flatMap(Schema.decodeUnknownEffect(SizeRows)), Effect.orDie);
          if ((sized[0]?.size ?? 0) > FRAME_BUDGET) return Option.none<EntryFrame>();
          const rows = yield* rowsOf({ ids }).pipe(Effect.orDie);
          const upsert = yield* toEntries(rows);
          return Option.some<EntryFrame>({ _tag: "changed", sequence: last.sequence, upsert });
        }),
      );
    });

    const subscribe = (target: EntryTarget, after: Sequence | null) =>
      Stream.unwrap(
        Effect.gen(function* () {
          // Joined before the first read, so a change committed in between is not missed.
          const signals = yield* changes.subscribe;
          const key = scopeKey(scopeOf(target));
          const resumed = after === null ? Option.none() : yield* changesSince(target, after);
          const first = Option.isSome(resumed) ? resumed.value : yield* snapshot(target);
          let sequence = first.sequence;
          const followUps = Stream.fromSubscription(signals).pipe(
            Stream.filter((scope) => scopeKey(scope) === key),
            Stream.mapEffect(() =>
              changesSince(target, sequence).pipe(
                // Too much changed at once to replay: start over.
                Effect.flatMap(
                  Option.match({ onNone: () => snapshot(target), onSome: Effect.succeed }),
                ),
              ),
            ),
            Stream.filter((frame) => frame._tag === "snapshot" || frame.upsert.length > 0),
            Stream.tap((frame) =>
              Effect.sync(() => {
                sequence = frame.sequence;
              }),
            ),
          );
          return Stream.concat(Stream.succeed(first), followUps);
        }),
      );

    const latest = (target: EntryTarget, limit: number) =>
      Effect.map(newest(target, null, limit, null), (page) => page.entries);

    const allOfKind = Effect.fn("Entries.ofKind")(function* (
      target: EntryTarget,
      kind: Entry["_tag"],
    ) {
      const rows = yield* sql`
        SELECT ${sql.literal(ENTRY_COLUMNS)} FROM entries
        WHERE ${targetColumn(target)} AND kind = ${kind}
        ORDER BY position
      `;
      const decoded = yield* Schema.decodeUnknownEffect(Schema.Array(EntryRow))(rows);
      return yield* toEntries(decoded);
    }, Effect.orDie);

    const ofKind = <K extends Entry["_tag"]>(target: EntryTarget, kind: K) =>
      Effect.map(allOfKind(target, kind), (found) =>
        found.filter((entry): entry is Extract<Entry, { readonly _tag: K }> => entry._tag === kind),
      );

    const allPending = Effect.fn("Entries.pending")(function* (
      target: EntryTarget,
      kinds: ReadonlyArray<Entry["_tag"]>,
    ) {
      if (kinds.length === 0) return [];
      // A card's status is a word on the oldest kinds, a tagged value on the rest.
      const rows = yield* sql`
        SELECT ${sql.literal(ENTRY_COLUMNS)} FROM entries
        WHERE ${targetColumn(target)} AND ${sql.in("kind", kinds)}
          AND 'pending' IN (
            json_extract(body_json, '$.status'), json_extract(body_json, '$.status._tag')
          )
        ORDER BY position
      `;
      const decoded = yield* Schema.decodeUnknownEffect(Schema.Array(EntryRow))(rows);
      return yield* toEntries(decoded);
    }, Effect.orDie);

    const pending = <K extends Entry["_tag"]>(target: EntryTarget, kinds: ReadonlyArray<K>) =>
      Effect.map(allPending(target, kinds), (found) =>
        found.filter((entry): entry is Extract<Entry, { readonly _tag: K }> =>
          kinds.some((kind) => kind === entry._tag),
        ),
      );

    const sentFromRow = SqlSchema.findOneOption({
      Request: EntryId,
      Result: SentFromRow,
      execute: (id) => sql`SELECT sent_via, sent_device_id FROM entries WHERE id = ${id}`,
    });
    const sentFrom = (id: EntryId) =>
      sentFromRow(id).pipe(
        Effect.orDie,
        Effect.map(
          Option.match({
            onNone: (): SentFrom => ({ via: null, device: null }),
            onSome: (row): SentFrom => ({ via: row.sent_via, device: row.sent_device_id }),
          }),
        ),
      );

    return Entries.of({
      append,
      sentFrom,
      update,
      react,
      find: findRow,
      history,
      latest,
      ofKind,
      pending,
      markRead,
      markUnread,
      summaries,
      subscribe,
    });
  }),
);
