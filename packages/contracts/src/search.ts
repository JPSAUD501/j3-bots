// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Message search (decision 0153): the words of every message the person
 * has, found across their bots' conversations, those bots' Telegram
 * conversations and their rooms, archived ones included. J3 Bots' own
 * messages and cards are not searched.
 */
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import { EntryId, EntryOrder, NonNegativeInt } from "./base.ts";
import { BotAuthor, EntryTarget } from "./entry.ts";

/** The most characters a search takes. */
export const MAX_SEARCH_QUERY_LENGTH = 200;

/** How many hits one page of a search holds. */
export const MESSAGE_SEARCH_PAGE = 30;

/**
 * What the person searches for: its words, each found at the start of a word,
 * case and accents set aside, every one in the same message. What is not a
 * letter or a digit only separates words.
 */
export const MessageSearchQuery = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(MAX_SEARCH_QUERY_LENGTH),
);

/** A run of a snippet's text, and whether it is a word the search found. */
export const SnippetPart = Schema.Struct({ text: Schema.String, match: Schema.Boolean });
export type SnippetPart = typeof SnippetPart.Type;

/**
 * A message the search found: where it is, its place there, who said it and
 * when, and a few words of it around what was found, in order. The words may
 * be of what it quotes, when the quote is what matched.
 */
export const MessageSearchHit = Schema.Struct({
  target: EntryTarget,
  entryId: EntryId,
  order: EntryOrder,
  author: Schema.Union([Schema.TaggedStruct("operator", {}), BotAuthor]),
  saidAt: Schema.DateTimeUtc,
  snippet: Schema.Array(SnippetPart),
});
export type MessageSearchHit = typeof MessageSearchHit.Type;

/** One page of a search's hits, best first, and whether more follow. */
export const MessageSearchPage = Schema.Struct({
  hits: Schema.Array(MessageSearchHit),
  more: Schema.Boolean,
});
export type MessageSearchPage = typeof MessageSearchPage.Type;

export const MessageSearchRpcs = RpcGroup.make(
  /**
   * The messages that hold `query`'s words, best match first, the newest
   * first among equals: `MESSAGE_SEARCH_PAGE` of them after the first
   * `offset`, and whether more follow. A query with no word finds nothing.
   * Only a server whose roster snapshot carries `messageSearch` serves it.
   */
  Rpc.make("messages.search", {
    payload: { query: MessageSearchQuery, offset: NonNegativeInt },
    success: MessageSearchPage,
  }),
);
