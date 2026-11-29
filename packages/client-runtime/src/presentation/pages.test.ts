// SPDX-License-Identifier: AGPL-3.0-or-later
import { type AskedPage, BotId, BrowserTabRef, MAX_MESSAGE_PAGES } from "@j3-bots/contracts";
import { describe, expect, it } from "vite-plus/test";
import { PAGE_MARK, placedMessage } from "../files/placed.ts";
import type { DraftMention } from "../stores/Drafts.ts";
import { parseMessageText } from "./messageText.ts";
import {
  pagedAt,
  type PagedWriting,
  pageKey,
  pageTitle,
  pageWords,
  rewrittenPages,
  sentPages,
  unpagedAt,
} from "./pages.ts";

const P = PAGE_MARK;
const tab = BrowserTabRef.make("tab-1");
const page = (asked: AskedPage["asked"], title = "Search"): AskedPage => ({
  tab,
  url: "https://www.example.com/search?q=hello&long=1",
  title,
  asked,
});
const whole = page({ _tag: "page" });
const picked = page({ _tag: "selection", text: "What  are you\nthinking?" });
const ana: DraftMention = { _tag: "bot", botId: BotId.make("ana"), label: "Ana", position: 6 };

const paged = (writing: PagedWriting, added: AskedPage, at: number) => {
  const next = pagedAt(writing, added, at);
  if (next === "full") throw new Error("Full");
  return next;
};

describe("a page the draft asks about (decision 0121)", () => {
  it("reads as its words and its title, or its site when it has no title", () => {
    expect(pageWords(picked)).toBe("What are you thinking?");
    expect(pageWords(whole)).toBeNull();
    expect(pageWords(page({ _tag: "link", url: "https://example.com/next" }))).toBe(
      "example.com/next",
    );
    expect(pageTitle(whole)).toBe("Search");
    expect(pageTitle(page({ _tag: "page" }, "  "))).toBe("example.com");
  });

  it("goes where the caret stood, among the pages in the order of their marks", () => {
    const blank: PagedWriting = { text: "about @Ana", mentions: [ana], pages: [] };
    const first = paged(blank, whole, 5);
    const both = paged(first, picked, 0);
    expect(both).toEqual({
      text: `${P}about${P} @Ana`,
      mentions: [{ ...ana, position: 8 }],
      pages: [picked, whole],
    });
    // Asked about again, a page stays where it is.
    expect(paged(both, picked, 8)).toBe(both);
    let full = blank;
    for (let index = 0; index < MAX_MESSAGE_PAGES; index += 1) {
      full = paged(full, page({ _tag: "selection", text: `words ${index}` }), 0);
    }
    expect(pagedAt(full, whole, 0)).toBe("full");
  });

  it("goes with its chip, and a chip an undo draws back for a page the draft let go goes too", () => {
    const both: PagedWriting = { text: `${P}about${P}`, mentions: [], pages: [picked, whole] };
    expect(unpagedAt(both, 0)).toEqual({ text: `about${P}`, mentions: [], pages: [whole] });
    // The field tells the chips' order: one deleted goes, and so does one it no longer knows.
    const deleted = rewrittenPages(both.pages, { text: `about${P}`, mentions: [] }, [
      pageKey(whole),
    ]);
    expect(deleted).toEqual({ writing: { text: `about${P}`, mentions: [] }, pages: [whole] });
    const moved = rewrittenPages(both.pages, { text: `${P}a${P}b${P}`, mentions: [] }, [
      pageKey(whole),
      "page:gone",
      pageKey(picked),
    ]);
    expect(moved).toEqual({
      writing: { text: `${P}ab${P}`, mentions: [] },
      pages: [whole, picked],
    });
    // Without the field's order, the text places every page the draft asks about.
    expect(rewrittenPages(both.pages, { text: "about", mentions: [] }).writing.text).toBe(
      `about${P}${P}`,
    );
  });

  it("is sent at its mark's place, and the bubble draws it there after a file placed with it", () => {
    const { text, offsets, pagePlaces } = placedMessage(`Is ${P}￼ true?`);
    const sent = sentPages([picked], pagePlaces, text);
    expect(sent).toEqual([{ ...picked, at: 3 }]);
    expect(parseMessageText(text, [], offsets, [], [3])).toEqual([
      {
        kind: "paragraph",
        inlines: [
          { kind: "text", text: "Is ", at: 0 },
          { kind: "file", index: 0 },
          { kind: "page", index: 0 },
          { kind: "text", text: " true?", at: 3 },
        ],
      },
    ]);
  });
});
