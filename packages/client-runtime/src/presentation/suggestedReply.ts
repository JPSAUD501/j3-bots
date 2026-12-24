// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type EntryPreview,
  entryStanding,
  type MessageEntry,
  type RosterItem,
  type SuggestedReply,
} from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";
import { isMark } from "../files/placed.ts";
import type { ConversationItem, ConversationState } from "../stores/Conversations.ts";
import type { Draft } from "../stores/Drafts.ts";

/** The conversation or room a reply is offered in, as the roster lists it. */
type Place =
  | Pick<Extract<RosterItem, { readonly _tag: "bot" }>, "_tag" | "bot" | "lastEntry">
  | Pick<Extract<RosterItem, { readonly _tag: "room" }>, "_tag" | "room" | "lastEntry">;

/** Whether an entry of this kind is something said there, and not only something that happened. */
const isSaid = (kind: ConversationItem["_tag"] | EntryPreview["kind"]): boolean => {
  // An entry this build does not know may be something said.
  if (kind === "outgoing" || kind === "unknown") return true;
  const standing = entryStanding(kind);
  return standing === "message" || standing === "call";
};

/**
 * Whether `said` is the last word for now: nobody in a room is at work, and a
 * bot is not in the turn it said it in, or stopped on a card or a failure. A
 * turn it started since, as for a room, and a routine's, whenever it began,
 * leave the offer where it is, so it does not come and go with work the
 * operator does not follow.
 */
const isLastWord = (place: Place, said: Pick<MessageEntry, "id" | "createdAt">): boolean => {
  if (place._tag === "room") return place.room.status === "active" && place.room.work === "none";
  const { state } = place.bot;
  switch (state._tag) {
    case "idle":
      return true;
    case "thinking":
    case "working":
      // A routine runs beside the conversation, so when it began says nothing of who spoke.
      return state.routine === undefined
        ? DateTime.isGreaterThan(state.since, said.createdAt)
        : state.routine.said !== said.id;
    case "waiting":
    case "blocked":
      return false;
  }
};

/**
 * The reply the empty composer offers, or null
 * (`docs/architecture/clients.md`, Suggested replies): the one the bot wrote
 * with the last message said there, or else, in a bot's own conversation, the
 * harness's guess after that same message. What only happened since (work, a
 * routine that ran) is passed over; anything said since, a message still on
 * its way out included, takes it away.
 *
 * The device may hold less of the conversation than there is: what it kept
 * from before, until the server answers, or what showed before the socket
 * closed, while the roster already tells of more. Neither offers a reply to
 * what is no longer the last thing said.
 *
 * A text holding a mark that places a draft's file or passage is never
 * offered: taken into the draft, it would stand for one that is not there.
 */
export function offeredReply(
  place: Place,
  { answered, stale, items }: Pick<ConversationState, "answered" | "stale" | "items">,
): SuggestedReply | null {
  if (!answered) return null;
  const last = items.findLast((item) => isSaid(item._tag));
  if (last?._tag !== "message" || last.author._tag !== "bot") return null;
  const listed = place.lastEntry;
  const held = items.findLast((item) => item._tag !== "outgoing") ?? last;
  // In step with the server, only its next message ends the offer. Out of step, a record it does
  // not hold tells of a gap, in which anything may have been said.
  if (listed !== null && (listed.order ?? 0) > held.order && (stale || isSaid(listed.kind))) {
    return null;
  }
  if (!isLastWord(place, last)) return null;
  const guess = place._tag === "bot" ? place.bot.suggestedReply : null;
  const text = last.suggestedReply ?? (guess?.after === last.id ? guess.text : undefined);
  return text === undefined || Array.from(text).some(isMark) ? null : { text, after: last.id };
}

/**
 * Whether `draft` leaves room for `reply`: it holds nothing yet, but for the
 * whole message the reply follows, as Reply quotes it. A reply to another
 * message, or a passage, asks for other words.
 */
export const draftTakesReply = (
  draft: Pick<Draft, "text" | "files" | "quotes">,
  reply: SuggestedReply,
): boolean =>
  draft.text === "" &&
  draft.files.length === 0 &&
  draft.quotes.every((quote) => quote.quoted._tag === "message" && quote.entryId === reply.after);

/** A space, as the keyboards of the interface's languages, and of others, type it in a field. */
const SPACES: ReadonlySet<string> = new Set([" ", "\u00a0", "\u3000"]);

/**
 * Whether `typed`, all an empty field holds after an edit, takes the reply it
 * offers: one space, on a touch screen, where there is no Tab key and a
 * message has no other use for one there.
 */
export const takesSuggestion = (typed: string): boolean => SPACES.has(typed);
