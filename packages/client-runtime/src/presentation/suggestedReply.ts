// SPDX-License-Identifier: AGPL-3.0-or-later
import { entryStanding, type RosterItem, type SuggestedReply } from "@j3-bots/contracts";
import { isMark } from "../files/placed.ts";
import type { ConversationItem } from "../stores/Conversations.ts";

/** The conversation or room a reply is offered in, as the roster lists it. */
type Place =
  | Pick<Extract<RosterItem, { readonly _tag: "bot" }>, "_tag" | "bot">
  | Pick<Extract<RosterItem, { readonly _tag: "room" }>, "_tag" | "room">;

/** Whether nobody there is at work, or waits on a card: what was said last stands. */
const atRest = (place: Place): boolean =>
  place._tag === "bot"
    ? place.bot.state._tag === "idle"
    : place.room.status === "active" && place.room.work === "none";

/**
 * The reply the empty composer offers, or null
 * (`docs/architecture/clients.md`, Suggested replies): the one the bot wrote
 * with the last message said there, or else, in a bot's own conversation, the
 * harness's guess after that same message. What only happened since (work, a
 * routine that ran) is passed over; anything said since, a message still on
 * its way out included, takes it away, and so does a bot at work, which may
 * yet say more.
 *
 * A text holding a mark that places a draft's file or passage is never
 * offered: taken into the draft, it would stand for one that is not there.
 */
export function offeredReply(
  place: Place,
  items: ReadonlyArray<ConversationItem>,
): SuggestedReply | null {
  if (!atRest(place)) return null;
  const last = items.findLast((item) => {
    // An entry this build does not know may be something said.
    if (item._tag === "outgoing" || item._tag === "unknown") return true;
    const standing = entryStanding(item._tag);
    return standing === "message" || standing === "call";
  });
  if (last?._tag !== "message" || last.author._tag !== "bot") return null;
  const guess = place._tag === "bot" ? place.bot.suggestedReply : null;
  const text = last.suggestedReply ?? (guess?.after === last.id ? guess.text : undefined);
  return text === undefined || Array.from(text).some(isMark) ? null : { text, after: last.id };
}

/** A space, as the keyboards of the interface's languages, and of others, type it in a field. */
const SPACES: ReadonlySet<string> = new Set([" ", "\u00a0", "\u3000"]);

/**
 * Whether `typed`, all an empty field holds after an edit, takes the reply it
 * offers: one space, on a touch screen, where there is no Tab key and a
 * message has no other use for one there.
 */
export const takesSuggestion = (typed: string): boolean => SPACES.has(typed);
