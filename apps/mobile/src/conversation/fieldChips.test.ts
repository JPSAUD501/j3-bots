// SPDX-License-Identifier: AGPL-3.0-or-later
import type { DraftFile } from "@j3-bots/client-runtime";
import {
  FILE_MARK,
  PAGE_MARK,
  pageKey,
  QUOTE_MARK,
  quoteKey,
} from "@j3-bots/client-runtime/presentation";
import { type AskedPage, BrowserTabRef, EntryId, type MessageQuote } from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";
import { chipsIn } from "./fieldChips.ts";

const file: DraftFile = {
  _tag: "uploading",
  key: "local-1",
  name: "plan.pdf",
  mediaType: "application/pdf",
  size: 10,
  sent: 0,
};
const passage: MessageQuote = {
  entryId: EntryId.make("entry-1"),
  author: { _tag: "operator" },
  saidAt: DateTime.makeUnsafe(0),
  quoted: { _tag: "passage", text: "at ten" },
};
const page: AskedPage = {
  tab: BrowserTabRef.make("tab-1"),
  url: "https://example.com/",
  title: "Example",
  asked: { _tag: "page" },
};

describe("the chips of the composer's field", () => {
  it("are its files, passages and pages in the order of their marks, each by the draft's index", () => {
    const text = `See ${PAGE_MARK}, ${FILE_MARK} and ${QUOTE_MARK}.`;
    expect(chipsIn(text, [file], [{ quote: passage, index: 1 }], [page])).toStrictEqual([
      { key: pageKey(page), chip: { _tag: "page", index: 0 } },
      { key: "local-1", chip: { _tag: "file", key: "local-1" } },
      { key: quoteKey(passage), chip: { _tag: "quote", index: 1 } },
    ]);
  });

  it("leaves out a mark with nothing to place", () => {
    expect(chipsIn(`${QUOTE_MARK}${PAGE_MARK}`, [], [], [page])).toStrictEqual([
      { key: pageKey(page), chip: { _tag: "page", index: 0 } },
    ]);
  });
});
