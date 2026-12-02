// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  BotId,
  EntryId,
  EntryOrder,
  type EntryTarget,
  type MessageSearchHit,
  RoomId,
  type SnippetPart,
} from "@j3-bots/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { Time } from "../persistence/columns.ts";

/**
 * Whose messages a search reads: every one the person has, or what a bot
 * can read, its own conversation and Telegram conversation and the rooms it
 * is a member of, archived or not (`read_room`'s rooms).
 */
export type SearchScope =
  | { readonly _tag: "person" }
  | { readonly _tag: "bot"; readonly botId: BotId; readonly roomIds: ReadonlyArray<RoomId> };

export interface SearchPage {
  readonly hits: ReadonlyArray<MessageSearchHit>;
  /** More hits follow those. */
  readonly more: boolean;
}

/**
 * The marks around a word the index found in a snippet: two noncharacters,
 * which Unicode keeps for a program's own use and no text is meant to hold.
 */
const MATCH_START = "﷐";
const MATCH_END = "﷑";

/** How many words a snippet holds around what was found. */
const SNIPPET_WORDS = 16;

/** How much a match in what a message quotes counts, beside one in its own words. */
const QUOTES_WEIGHT = 0.5;

/**
 * A search's words as an FTS5 query: each word found at the start of a word,
 * every one in the same message, so the person's half-typed last word finds
 * already. What is no letter or digit only separates words, so nothing they
 * type is read as FTS5's own syntax. `null` for a search with no word.
 */
const toMatch = (query: string): string | null => {
  const words = query.split(/[^\p{L}\p{N}\p{M}]+/u).filter((word) => word !== "");
  return words.length === 0 ? null : words.map((word) => `"${word}"*`).join(" ");
};

/** A snippet the index marked, as its runs: what was found and what is around it. */
const toParts = (marked: string): ReadonlyArray<SnippetPart> => {
  const parts: Array<SnippetPart> = [];
  let match = false;
  let run = "";
  const close = () => {
    if (run !== "") parts.push({ text: run, match });
    run = "";
  };
  for (const character of marked) {
    if (character === MATCH_START || character === MATCH_END) {
      close();
      match = character === MATCH_START;
    } else {
      run += character;
    }
  }
  close();
  return parts;
};

const HitRow = Schema.Struct({
  id: EntryId,
  position: EntryOrder,
  conversation_bot_id: Schema.NullOr(BotId),
  room_id: Schema.NullOr(RoomId),
  telegram_bot_id: Schema.NullOr(BotId),
  author_kind: Schema.Literals(["operator", "bot"]),
  author_bot_id: Schema.NullOr(BotId),
  created_at: Time,
  snippet: Schema.String,
});
type HitRow = typeof HitRow.Type;

/** Where a hit is; `null` for a row whose place the table's checks would never leave empty. */
const targetOf = (row: HitRow): EntryTarget | null =>
  row.conversation_bot_id !== null
    ? { _tag: "conversation", botId: row.conversation_bot_id }
    : row.room_id !== null
      ? { _tag: "room", roomId: row.room_id }
      : row.telegram_bot_id !== null
        ? { _tag: "telegram", botId: row.telegram_bot_id }
        : null;

const toHit = (row: HitRow): ReadonlyArray<MessageSearchHit> => {
  const target = targetOf(row);
  if (target === null) return [];
  return [
    {
      target,
      entryId: row.id,
      order: row.position,
      author:
        row.author_kind === "bot" && row.author_bot_id !== null
          ? { _tag: "bot", botId: row.author_bot_id }
          : { _tag: "operator" },
      saidAt: row.created_at,
      snippet: toParts(row.snippet),
    },
  ];
};

/**
 * The words of messages, searched (decision 0153), through the index
 * `message_search` that migration 0096 keeps in step with the entries: the
 * person's messages and the bots', never J3 Bots' own, best match first by
 * bm25, a match in what a message quotes counting half, and the newest first
 * among equals.
 */
export class MessageSearch extends Context.Service<
  MessageSearch,
  {
    readonly search: (input: {
      readonly query: string;
      readonly scope: SearchScope;
      readonly offset: number;
      readonly limit: number;
    }) => Effect.Effect<SearchPage>;
  }
>()("@j3-bots/server/search/MessageSearch") {}

export const layer = Layer.effect(
  MessageSearch,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const within = (scope: SearchScope) => {
      if (scope._tag === "person") return sql`1`;
      const own = sql`(e.conversation_bot_id = ${scope.botId} OR e.telegram_bot_id = ${scope.botId})`;
      return scope.roomIds.length === 0
        ? own
        : sql`(${own} OR ${sql.in("e.room_id", scope.roomIds)})`;
    };

    const search = Effect.fn("MessageSearch.search")(function* (input: {
      readonly query: string;
      readonly scope: SearchScope;
      readonly offset: number;
      readonly limit: number;
    }) {
      const match = toMatch(input.query);
      if (match === null) return { hits: [], more: false } satisfies SearchPage;
      const rows = yield* SqlSchema.findAll({
        Request: Schema.Void,
        Result: HitRow,
        execute: () => sql`
          SELECT e.id, e.position, e.conversation_bot_id, e.room_id, e.telegram_bot_id,
            e.author_kind, e.author_bot_id, e.created_at,
            snippet(message_search, -1, ${MATCH_START}, ${MATCH_END}, '…', ${SNIPPET_WORDS})
              AS snippet
          FROM message_search JOIN entries AS e ON e.seq = message_search.rowid
          WHERE message_search MATCH ${match} AND ${within(input.scope)}
          ORDER BY bm25(message_search, 1.0, ${QUOTES_WEIGHT}), e.seq DESC
          LIMIT ${input.limit + 1} OFFSET ${input.offset}
        `,
      })(undefined).pipe(Effect.orDie);
      return {
        hits: rows.slice(0, input.limit).flatMap(toHit),
        more: rows.length > input.limit,
      } satisfies SearchPage;
    });

    return { search };
  }),
);
