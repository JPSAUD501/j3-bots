// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  BotId,
  EntryId,
  EntryOrder,
  MAX_QUOTE_PASSAGE_LENGTH,
  MAX_QUOTES,
  type MessageQuote,
} from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";
import { FILE_MARK, placedMessage, QUOTE_MARK } from "../files/placed.ts";
import type { DraftMention } from "../stores/Drafts.ts";
import {
  draftQuotesShown,
  passageOf,
  type QuotableMessage,
  quotedAt,
  type QuotedWriting,
  quoteKey,
  quoteRequestOf,
  quoteText,
  replyTo,
  rewrittenQuotes,
  sentQuotes,
  unquotedAt,
  withComment,
  withQuote,
} from "./quotes.ts";

const message = (id: string, text: string): QuotableMessage => ({
  _tag: "message",
  id: EntryId.make(id),
  order: EntryOrder.make(1),
  author: { _tag: "operator" },
  createdAt: DateTime.makeUnsafe("2026-11-20T12:00:00Z"),
  text,
  attachments: [],
  mentions: { _tag: "bots", ids: [] },
  delivery: { _tag: "delivered" },
  commandId: null,
});

const passage = (source: QuotableMessage, words: string): MessageQuote => {
  const start = source.text.indexOf(words);
  const quote = passageOf(source, start, start + words.length);
  if (quote === null || quote === "too-long") throw new Error(`No passage "${words}"`);
  return quote;
};

describe("quotes", () => {
  const plans = message("plans", "Two plans: a quick one, or a careful one with `tests`.");
  const notes = message("notes", "Notes for later.");

  it("keeps one reply, first, and each passage once, up to the most a message takes", () => {
    const added = (quotes: ReadonlyArray<MessageQuote>, quote: MessageQuote) => {
      const next = withQuote(quotes, quote);
      if (next === "full") throw new Error("Full");
      return next;
    };
    const quick = passage(plans, "a quick one");
    const one = added([], quick);
    // The same passage again changes nothing, unless it brings a comment, which it takes in place;
    // quoted again bare, it keeps the comment it has.
    expect(added(one, quick)).toEqual([quick]);
    const remarked = withComment(quick, "  Too fast?  ");
    expect(added([quick, passage(plans, "careful")], remarked)).toEqual([
      remarked,
      passage(plans, "careful"),
    ]);
    expect(added([remarked], quick)).toEqual([remarked]);
    // A reply goes first, and another reply takes its place.
    const replied = added(added(one, replyTo(plans)), replyTo(notes));
    expect(replied).toEqual([replyTo(notes), quick]);
    const full = added(replied, passage(plans, "careful"));
    expect(full).toHaveLength(MAX_QUOTES);
    expect(withQuote(full, passage(plans, "Two"))).toBe("full");
    // A reply still takes the place of the reply when the draft is full.
    expect(added(full, replyTo(plans))[0]).toEqual(replyTo(plans));
  });

  it("comments a passage in the operator's words, trimmed, and never a reply", () => {
    const quick = passage(plans, "a quick one");
    expect(quoteRequestOf(withComment(quick, "  Too fast?\n"))).toEqual({
      entryId: plans.id,
      passage: "a quick one",
      comment: "Too fast?",
      start: plans.text.indexOf("a quick one"),
    });
    // Spaces alone take the comment off.
    expect(withComment(withComment(quick, "Too fast?"), "  ")).toEqual(quick);
    expect(withComment(replyTo(plans), "Yes")).toEqual(replyTo(plans));
  });

  it("quotes a selection trimmed, and nothing for spaces alone or past the longest passage", () => {
    const start = plans.text.indexOf("a quick");
    expect(passageOf(plans, start - 1, start + "a quick one".length + 1)).toMatchObject({
      quoted: { _tag: "passage", text: "a quick one,", start },
    });
    expect(passageOf(plans, 3, 4)).toBeNull();
    const long = message("long", "word ".repeat(MAX_QUOTE_PASSAGE_LENGTH));
    expect(passageOf(long, 0, long.text.length)).toBe("too-long");
  });

  it("reads a passage as picked, and a reply's start as its bubble shows it, … where it went on", () => {
    expect(quoteText(passage(plans, "careful one with `tests`"))).toBe("careful one with `tests`");
    const fence = message("fence", "Open the block with ```json\nand close it.");
    expect(quoteText(passage(fence, "```json"))).toBe("```json");
    expect(quoteText(replyTo(plans))).toBe("Two plans: a quick one, or a careful one with tests.");
    const long = message("long", `${"word ".repeat(100)}end`);
    expect(quoteText(replyTo(long))).toMatch(/^word word .*…$/u);
    expect(quoteText(replyTo(notes))).toBe("Notes for later.");
  });

  describe("placed in a draft's text (decision 0118)", () => {
    const Q = QUOTE_MARK;
    const quick = passage(plans, "a quick one");
    const careful = passage(plans, "careful");
    const later = passage(notes, "later");
    const ana: DraftMention = { _tag: "bot", botId: BotId.make("ana"), label: "Ana", position: 9 };
    const quoted = (writing: QuotedWriting, quote: MessageQuote, at?: number) => {
      const next = quotedAt(writing, quote, at);
      if (next === "full") throw new Error("Full");
      return next;
    };

    it("goes where the caret stood, among the passages in the order of their marks", () => {
      const blank: QuotedWriting = { text: "do this @Ana", mentions: [ana], quotes: [] };
      const first = quoted(blank, careful, 7);
      // Placed before it, the second passage goes first; the mention after them moves along.
      const both = quoted(first, quick, 2);
      expect(both).toEqual({
        text: `do${Q} this${Q} @Ana`,
        mentions: [{ ...ana, position: 11 }],
        quotes: [quick, careful],
      });
      // A reply goes first and has no place; a passage quoted again keeps its own.
      const replied = quoted(both, replyTo(notes), 0);
      expect(replied.text).toBe(both.text);
      expect(replied.quotes).toEqual([replyTo(notes), quick, careful]);
      expect(quoted(replied, withComment(careful, "Why?"), 0).text).toBe(both.text);
      expect(quotedAt(replied, later, 0)).toBe("full");
    });

    it("shows the passages its marks place in the text, and the rest above it", () => {
      // Placed nowhere, as the Android app quotes, a passage follows those that are placed.
      const draft = quoted(quoted({ text: "ok", mentions: [], quotes: [] }, quick, 2), later);
      const shown = draftQuotesShown(draft.quotes, draft.text);
      expect(shown.placed.map(({ index }) => index)).toEqual([0]);
      expect(shown.above.map(({ index }) => index)).toEqual([1]);
    });

    it("is taken out with its mark, and one placed nowhere leaves the text as it is", () => {
      const named: DraftMention = { ...ana, position: 4 };
      const draft = quoted(
        quoted({ text: "a b @Ana", mentions: [named], quotes: [] }, quick, 1),
        later,
      );
      const moved: DraftMention = { ...ana, position: 5 };
      expect(draft.mentions).toEqual([moved]);
      expect(unquotedAt(draft, 0)).toEqual({
        text: "a b @Ana",
        mentions: [named],
        quotes: [later],
      });
      expect(unquotedAt(draft, 1)).toEqual({
        text: `a${Q} b @Ana`,
        mentions: [moved],
        quotes: [quick],
      });
    });

    it("follows the field: a chip deleted takes its passage, one moved moves it", () => {
      const draft = quoted(quoted({ text: "a b", mentions: [], quotes: [] }, quick, 1), careful, 4);
      expect(draft.text).toBe(`a${Q} b${Q}`);
      // Backspace over the first chip.
      const deleted = rewrittenQuotes(draft.quotes, draft.text, { text: `a b${Q}`, mentions: [] }, [
        quoteKey(careful),
      ]);
      expect(deleted.quotes).toEqual([careful]);
      expect(deleted.writing.text).toBe(`a b${Q}`);
      const swapped = rewrittenQuotes(
        draft.quotes,
        draft.text,
        { text: `${Q}${Q}`, mentions: [] },
        [quoteKey(careful), quoteKey(quick)],
      );
      expect(swapped.quotes).toEqual([careful, quick]);
      // Undo after Backspace draws the first chip back, though the draft no longer quotes it:
      // its mark goes, and the second passage stays at its own.
      const undone = rewrittenQuotes(
        deleted.quotes,
        deleted.writing.text,
        { text: `a${Q} b${Q}`, mentions: [] },
        [quoteKey(quick), quoteKey(careful)],
      );
      expect(undone.quotes).toEqual([careful]);
      expect(undone.writing.text).toBe(`a b${Q}`);
      // Text that holds no marks any more, as a prompt's that replaces the draft, places none.
      const replaced = rewrittenQuotes(draft.quotes, draft.text, { text: "new", mentions: [] });
      expect(replaced.quotes).toEqual(draft.quotes);
      expect(draftQuotesShown(replaced.quotes, replaced.writing.text).placed).toEqual([]);
    });

    it("is sent at its place in the message's text, beside the files, as the bubble draws it back", () => {
      const M = FILE_MARK;
      const draft = quoted(
        quoted({ text: ` see ${M}, ok `, mentions: [], quotes: [replyTo(notes)] }, quick, 5),
        later,
      );
      const { text, quotePlaces } = placedMessage(draft.text);
      expect(text).toBe("see , ok");
      const sent = sentQuotes(draft.quotes, quotePlaces);
      expect(sent.map((quote) => quote.at)).toEqual([undefined, 4, undefined]);
      expect(quoteRequestOf(sent[1] ?? quick)).toMatchObject({ passage: "a quick one", at: 4 });
    });
  });
});
