// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type Entry,
  MAX_QUOTE_COMMENT_LENGTH,
  MAX_QUOTE_PASSAGE_LENGTH,
  MAX_QUOTES,
  type MessageEntry,
  type MessageQuote,
  quoteOpening,
  type QuoteRequest,
} from "@j3-bots/contracts";
import {
  fittedQuoteMarks,
  insertMarks,
  markCount,
  QUOTE_MARK,
  withoutMarks,
  type Writing,
} from "../files/placed.ts";

/**
 * Quotes (decision 0094): a reply quotes a whole message, a quote a passage
 * of its text. A message carries at most `MAX_QUOTES`, a reply among them at
 * most once, and first.
 */

/** A message that can be quoted: the operator's or a bot's, which the server has. */
export type QuotableMessage = MessageEntry & {
  readonly author: Exclude<MessageEntry["author"], { readonly _tag: "system" }>;
};

/** Whether `entry` can be quoted: a message the operator or a bot wrote. J3 Bots' own are notices. */
export const isQuotable = (entry: Entry): entry is QuotableMessage =>
  entry._tag === "message" && entry.author._tag !== "system";

/** A reply to `message`: the message quoted whole. */
export const replyTo = (message: QuotableMessage): MessageQuote => ({
  entryId: message.id,
  author: message.author,
  saidAt: message.createdAt,
  quoted: quoteOpening(message.text),
});

/**
 * "Reply in app" on a message of a bot's Telegram conversation: a reply to it
 * in the bot's conversation in the apps, marked as brought over from Telegram
 * (decision 0135), where the person goes on with what was said there.
 */
export const replyInApp = (message: QuotableMessage): MessageQuote => ({
  ...replyTo(message),
  channel: "telegram",
});

/**
 * What a selection of `message`'s text, from `start` to `end`, quotes: the
 * passage, trimmed, and where it starts in the text; `too-long` past
 * `MAX_QUOTE_PASSAGE_LENGTH`; `null` when it holds only spaces.
 */
export const passageOf = (
  message: QuotableMessage,
  start: number,
  end: number,
): MessageQuote | "too-long" | null => {
  const from = Math.max(0, start);
  const selected = message.text.slice(from, Math.max(from, end));
  const text = selected.trim();
  if (text === "") return null;
  if (text.length > MAX_QUOTE_PASSAGE_LENGTH) return "too-long";
  return {
    entryId: message.id,
    author: message.author,
    saidAt: message.createdAt,
    quoted: {
      _tag: "passage",
      text,
      start: from + selected.length - selected.trimStart().length,
    },
  };
};

/**
 * What `message.send` names of a quote, with the operator's comment on a
 * passage, where it starts in its message and where it stands in the one sent.
 */
export const quoteRequestOf = (quote: MessageQuote): QuoteRequest =>
  quote.quoted._tag === "passage"
    ? {
        entryId: quote.entryId,
        passage: quote.quoted.text,
        ...(quote.comment === undefined ? {} : { comment: quote.comment }),
        ...(quote.quoted.start === undefined ? {} : { start: quote.quoted.start }),
        ...(quote.at === undefined ? {} : { at: quote.at }),
      }
    : { entryId: quote.entryId };

/**
 * What tells a quote apart from the others of a message or a draft: its
 * message, and the passage it picks, if any. A field keys a passage's chip by
 * it (decision 0118).
 */
export const quoteKey = (quote: MessageQuote): string =>
  `${QUOTE_KEY}${quote.entryId}:${quote.quoted._tag === "passage" ? quote.quoted.text : ""}`;

const QUOTE_KEY = "quote:";

/**
 * `quote` with the operator's comment on it (decision 0106), trimmed; none
 * when it is only spaces, and none on a reply, whose message is its comment.
 */
export const withComment = (quote: MessageQuote, comment: string): MessageQuote => {
  const { entryId, author, saidAt, quoted, at } = quote;
  const bare: MessageQuote = {
    entryId,
    author,
    saidAt,
    quoted,
    ...(at === undefined ? {} : { at }),
  };
  const trimmed = comment.trim().slice(0, MAX_QUOTE_COMMENT_LENGTH).trim();
  return trimmed === "" || quote.quoted._tag !== "passage" ? bare : { ...bare, comment: trimmed };
};

const passageKey = (quote: MessageQuote) =>
  quote.quoted._tag === "passage" ? quote.quoted.text : null;

/** Whether two quotes quote the same: the same message, whole or by the same passage. */
const sameQuote = (one: MessageQuote, other: MessageQuote) =>
  one.entryId === other.entryId && passageKey(one) === passageKey(other);

/** Whether two lists hold the same quotes, in the same order, with the same comments. */
export const sameQuotes = (one: ReadonlyArray<MessageQuote>, other: ReadonlyArray<MessageQuote>) =>
  one.length === other.length &&
  one.every((quote, index) => {
    const twin = other[index];
    return twin !== undefined && sameQuote(quote, twin) && quote.comment === twin.comment;
  });

/** Whether `quotes` already hold `quote`: the same message, whole or by the same passage. */
export const holdsQuote = (quotes: ReadonlyArray<MessageQuote>, quote: MessageQuote) =>
  quotes.some((one) => sameQuote(one, quote));

/**
 * A draft's quotes with `quote` added: a reply replaces the draft's reply,
 * first; a passage goes `among` the passages (by default last), or, quoted
 * already, takes the place of its twin with the comment it brings now,
 * keeping the twin's when it brings none, so quoting it again never loses
 * what the operator wrote. `full` when the draft has `MAX_QUOTES` and
 * `quote` replaces none of them.
 */
export const withQuote = (
  quotes: ReadonlyArray<MessageQuote>,
  quote: MessageQuote,
  among?: number,
): ReadonlyArray<MessageQuote> | "full" => {
  if (quote.quoted._tag === "message") {
    const others = quotes.filter((one) => one.quoted._tag !== "message");
    if (others.length >= MAX_QUOTES) return "full";
    return [quote, ...others];
  }
  const twin = quotes.findIndex((one) => sameQuote(one, quote));
  if (twin !== -1) {
    // Quoted again: a comment it brings replaces the one there; none keeps it.
    const kept = quotes[twin]?.comment;
    return quotes.with(
      twin,
      quote.comment === undefined && kept !== undefined ? { ...quote, comment: kept } : quote,
    );
  }
  if (quotes.length >= MAX_QUOTES) return "full";
  if (among === undefined) return [...quotes, quote];
  // The reply, first, stays before every passage.
  const first = replyIn(quotes) === null ? 0 : 1;
  return quotes.toSpliced(Math.min(first + Math.max(among, 0), quotes.length), 0, quote);
};

/**
 * A draft's quotes after an edit of its text (decision 0118): its first
 * `placed` passages stood at the text's quote marks, in order, and the
 * passages `order` names by `quoteKey` stand there now, in that order. One it
 * no longer names was taken out with its chip. The reply, and the passages
 * placed nowhere, stay as they were.
 */
export const reorderedQuotes = (
  quotes: ReadonlyArray<MessageQuote>,
  placed: number,
  order: ReadonlyArray<string>,
): ReadonlyArray<MessageQuote> => {
  const reply = replyIn(quotes);
  const passages = quotes.filter((quote) => quote.quoted._tag === "passage");
  const standing = passages.slice(0, placed);
  const moved = order.flatMap((key) => standing.filter((quote) => quoteKey(quote) === key));
  const next = [...(reply === null ? [] : [reply]), ...moved, ...passages.slice(placed)];
  return sameQuotes(next, quotes) ? quotes : next;
};

/** Whether a draft with `quotes` takes one more passage. */
export const takesPassage = (quotes: ReadonlyArray<MessageQuote>) => quotes.length < MAX_QUOTES;

/** The reply among `quotes`, if any. */
export const replyIn = (quotes: ReadonlyArray<MessageQuote>) =>
  quotes.find((quote) => quote.quoted._tag === "message") ?? null;

/** Whether a draft with `quotes` takes a reply: one in place of its own, or one more quote. */
export const takesReply = (quotes: ReadonlyArray<MessageQuote>) =>
  replyIn(quotes) !== null || quotes.length < MAX_QUOTES;

/**
 * What a quote's card reads, as one line: the passage as the operator picked
 * it, or the start of the message as its bubble shows it, with the marks
 * that set code apart left out, and `…` where the message went on. Empty for
 * a message of files alone.
 */
export const quoteText = (quote: MessageQuote): string => {
  const line = (text: string) => text.replace(/\s+/g, " ").trim();
  if (quote.quoted._tag === "passage") return line(quote.quoted.text);
  const shown = quote.quoted.opening.replace(/```[\w+-]*/g, " ").replace(/`([^`\n]+)`/g, "$1");
  return `${line(shown)}${quote.quoted.more ? "…" : ""}`;
};

/** A quote of a message or a draft, and its index among their quotes. */
export interface IndexedQuote {
  readonly quote: MessageQuote;
  readonly index: number;
}

/**
 * Where a draft's quotes show (decision 0118): the passages its text's quote
 * marks place, in their order, each drawn at its mark, and the rest above
 * the text, the reply first. Its first passages are the placed ones.
 */
export const draftQuotesShown = (
  quotes: ReadonlyArray<MessageQuote>,
  text: string,
): {
  readonly placed: ReadonlyArray<IndexedQuote>;
  readonly above: ReadonlyArray<IndexedQuote>;
} => {
  const marks = markCount(text, QUOTE_MARK);
  const placed: Array<IndexedQuote> = [];
  const above: Array<IndexedQuote> = [];
  for (const [index, quote] of quotes.entries()) {
    if (quote.quoted._tag === "passage" && placed.length < marks) placed.push({ quote, index });
    else above.push({ quote, index });
  }
  return { placed, above };
};

/**
 * Where a sent message's quotes show (decision 0118): those placed in its
 * text (`at`), each drawn there, in order, and the rest above the text, as
 * every quote of a message sent before places were.
 */
export const sentQuotesShown = (
  quotes: ReadonlyArray<MessageQuote>,
): {
  readonly placed: ReadonlyArray<MessageQuote & { readonly at: number }>;
  readonly above: ReadonlyArray<MessageQuote>;
} => ({
  placed: quotes.flatMap((quote) => (quote.at === undefined ? [] : [{ ...quote, at: quote.at }])),
  above: quotes.filter((quote) => quote.at === undefined),
});

/** A draft's writing with what it quotes, whose first passages its quote marks place. */
export interface QuotedWriting extends Writing {
  readonly quotes: ReadonlyArray<MessageQuote>;
}

/** How many passages `quotes` hold. */
const passageCount = (quotes: ReadonlyArray<MessageQuote>) =>
  quotes.filter((quote) => quote.quoted._tag === "passage").length;

/**
 * `writing` quoting `quote` too (`withQuote`): a new passage given a place
 * gets its mark at `at` in the text, and goes among the passages its marks
 * place, where that mark is (decision 0118). Without `at`, or for a reply or
 * a passage quoted already, the text stays as it is.
 */
export const quotedAt = <W extends QuotedWriting>(
  writing: W,
  quote: MessageQuote,
  at?: number,
): W | "full" => {
  if (quote.quoted._tag === "message" || at === undefined || holdsQuote(writing.quotes, quote)) {
    const quotes = withQuote(writing.quotes, quote);
    return quotes === "full" ? "full" : { ...writing, quotes };
  }
  const marked = insertMarks(writing, at, 1, QUOTE_MARK);
  const quotes = withQuote(writing.quotes, quote, marked.index);
  return quotes === "full"
    ? "full"
    : { ...writing, text: marked.text, mentions: marked.mentions, quotes };
};

/** `writing` without its quote at `index`, nor that passage's mark when the text placed it. */
export const unquotedAt = <W extends QuotedWriting>(writing: W, index: number): W => {
  const quote = writing.quotes[index];
  if (quote === undefined) return writing;
  const quotes = writing.quotes.toSpliced(index, 1);
  // Its index among the passages, whose first ones the marks place.
  const passage = passageCount(writing.quotes.slice(0, index));
  return quote.quoted._tag === "passage" && passage < markCount(writing.text, QUOTE_MARK)
    ? { ...writing, ...withoutMarks(writing, (mark) => mark === passage, QUOTE_MARK), quotes }
    : { ...writing, quotes };
};

/**
 * What a draft that quoted `quotes`, with its text `before`, quotes once its
 * text is `writing`, and that text with no more quote marks than passages.
 * `order` names, by key, what the new text's marks place as a field tells it
 * (`reorderedQuotes`); without it the passages stay, and those the text no
 * longer marks are placed nowhere.
 */
export const rewrittenQuotes = (
  quotes: ReadonlyArray<MessageQuote>,
  before: string,
  writing: Writing,
  order?: ReadonlyArray<string>,
): { readonly writing: Writing; readonly quotes: ReadonlyArray<MessageQuote> } => {
  if (order === undefined) {
    return { writing: fittedQuoteMarks(writing, passageCount(quotes)), quotes };
  }
  const placed = markCount(before, QUOTE_MARK);
  const standing = new Set(
    quotes
      .filter((quote) => quote.quoted._tag === "passage")
      .slice(0, placed)
      .map(quoteKey),
  );
  // The passages' chips, in the order of the text's quote marks; the rest of `order` is files'.
  const marked = order.filter((key) => key.startsWith(QUOTE_KEY));
  // A chip of a passage the draft no longer quotes, as an undo draws back, goes with its mark.
  const gone = new Set(marked.flatMap((key, index) => (standing.has(key) ? [] : [index])));
  const kept =
    gone.size === 0 ? writing : withoutMarks(writing, (index) => gone.has(index), QUOTE_MARK);
  const next = reorderedQuotes(quotes, placed, marked);
  return { writing: fittedQuoteMarks(kept, passageCount(next)), quotes: next };
};

/**
 * `quotes` as a draft sends them: its first passages each at the place of
 * its mark in the message's text (`placedMessage`'s `quotePlaces`), in order.
 */
export const sentQuotes = (
  quotes: ReadonlyArray<MessageQuote>,
  places: ReadonlyArray<number>,
): ReadonlyArray<MessageQuote> => {
  let passage = 0;
  return quotes.map((quote) => {
    if (quote.quoted._tag !== "passage") return quote;
    const at = places[passage];
    passage += 1;
    return at === undefined ? quote : { ...quote, at };
  });
};
