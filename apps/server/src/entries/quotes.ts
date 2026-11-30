// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  attachmentOffsetsFit,
  type EntryId,
  type EntryTarget,
  Invalid,
  type MessageEntry,
  type MessageQuote,
  QUOTE_CONTEXT_LENGTH,
  quoteOpening,
  type QuoteRequest,
} from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type { Entries } from "./Entries.ts";
import { sameTarget } from "./sameTarget.ts";

/** A run of spaces, and the end of a line, as one space: the context a quote keeps reads as a line. */
const oneLine = (text: string) => text.replace(/\s+/g, " ");

const isHigh = (unit: number) => unit >= 0xd800 && unit <= 0xdbff;
const isLow = (unit: number) => unit >= 0xdc00 && unit <= 0xdfff;

/**
 * The words of `text` next to the passage at `[start, end)`, as a quote keeps
 * them: at most `QUOTE_CONTEXT_LENGTH` characters on each side, spaces run
 * together, never half of a pair of UTF-16 code units.
 */
const contextAround = (
  text: string,
  start: number,
  end: number,
): { readonly before: string; readonly after: string } => {
  const before = oneLine(text.slice(0, start));
  const after = oneLine(text.slice(end));
  let from = Math.max(0, before.length - QUOTE_CONTEXT_LENGTH);
  if (isLow(before.charCodeAt(from))) from += 1;
  let to = Math.min(after.length, QUOTE_CONTEXT_LENGTH);
  if (isHigh(after.charCodeAt(to - 1))) to -= 1;
  return { before: before.slice(from), after: after.slice(0, to) };
};

/**
 * A message as a quote keeps it: whole, or the passage of its text given,
 * which must be there word for word, with the operator's comment on it.
 * A passage is found where `start` says it starts, or else where it first
 * appears, and keeps where that is and the words next to it.
 * `null` for anything a message cannot quote: J3 Bots' own message, a
 * passage not in the text, or not at `start`, one that is not trimmed, or a
 * comment or a `start` on a whole message, whose reply is the message itself.
 */
export const quoteOf = (
  message: MessageEntry,
  passage: string | null,
  comment: string | null = null,
  start: number | null = null,
): MessageQuote | null => {
  const { author } = message;
  if (author._tag === "system") return null;
  if (passage === null) {
    if (comment !== null || start !== null) return null;
    return {
      entryId: message.id,
      author,
      saidAt: message.createdAt,
      quoted: quoteOpening(message.text),
    };
  }
  if (passage.trim() !== passage) return null;
  const at = start ?? message.text.indexOf(passage);
  if (at === -1 || !message.text.startsWith(passage, at)) return null;
  const context = contextAround(message.text, at, at + passage.length);
  return {
    entryId: message.id,
    author,
    saidAt: message.createdAt,
    quoted: {
      _tag: "passage",
      text: passage,
      start: at,
      ...(context.before === "" ? {} : { before: context.before }),
      ...(context.after === "" ? {} : { after: context.after }),
    },
    ...(comment === null ? {} : { comment }),
  };
};

/**
 * The message `entryId` names, when it is a message of `target`; none
 * otherwise, so a reply across conversations or rooms finds nothing.
 */
export const messageIn = Effect.fn("quotes.messageIn")(function* (
  entries: Entries["Service"],
  target: EntryTarget,
  entryId: EntryId,
) {
  const found = yield* entries.find(entryId);
  return Option.flatMap(found, ({ target: where, entry }) =>
    entry._tag === "message" && sameTarget(where, target) ? Option.some(entry) : Option.none(),
  );
});

/**
 * The message `entryId` names, when a message sent to `target` may quote it:
 * one of `target`, or, in a bot's conversation, one of the bot's Telegram
 * conversation (`elsewhere`), which the person brings over to go on in the
 * app (decision 0135). Never the other way: Telegram quotes only its own.
 */
const quotableIn = Effect.fn("quotes.quotableIn")(function* (
  entries: Entries["Service"],
  target: EntryTarget,
  entryId: EntryId,
) {
  const found = yield* entries.find(entryId);
  return Option.flatMap(found, ({ target: where, entry }) => {
    if (entry._tag !== "message") return Option.none();
    if (sameTarget(where, target)) return Option.some({ message: entry, elsewhere: false });
    const fromTelegram =
      target._tag === "conversation" && where._tag === "telegram" && where.botId === target.botId;
    return fromTelegram ? Option.some({ message: entry, elsewhere: true }) : Option.none();
  });
});

/**
 * The operator's quotes, as the message keeps them (decision 0094): each a
 * message `target` may quote (`quotableIn`), quoted whole at most once among them (a reply), each
 * passage word for word in its message's text, a comment only on a passage
 * (decision 0106), and none twice. A passage placed in the message's `text`
 * keeps its place (decision 0118): within the text, never before the place
 * of a passage ahead of it, and never between the halves of a character; a
 * reply takes none. Anything else refuses them all with `Invalid("quotes")`.
 */
export const resolveQuotes = Effect.fn("quotes.resolve")(function* (
  entries: Entries["Service"],
  target: EntryTarget,
  requests: ReadonlyArray<QuoteRequest>,
  text: string,
) {
  const keys = requests.map((request) => `${request.entryId}\u0000${request.passage ?? ""}`);
  const places = requests.flatMap((request) => (request.at === undefined ? [] : [request.at]));
  if (
    new Set(keys).size !== keys.length ||
    requests.filter((request) => request.passage === undefined).length > 1 ||
    requests.some((request) => request.passage === undefined && request.at !== undefined) ||
    !attachmentOffsetsFit(text, places.length, places)
  ) {
    return yield* new Invalid({ reason: "quotes" });
  }
  const quotes: Array<MessageQuote> = [];
  for (const request of requests) {
    const found = yield* quotableIn(entries, target, request.entryId);
    if (Option.isNone(found)) return yield* new Invalid({ reason: "quotes" });
    const quote = quoteOf(
      found.value.message,
      request.passage ?? null,
      request.comment ?? null,
      request.start ?? null,
    );
    if (quote === null) return yield* new Invalid({ reason: "quotes" });
    quotes.push({
      ...quote,
      ...(request.at === undefined ? {} : { at: request.at }),
      ...(found.value.elsewhere ? { channel: "telegram" as const } : {}),
    });
  }
  return quotes;
});
