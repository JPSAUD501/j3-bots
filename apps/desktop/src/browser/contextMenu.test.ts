// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { BotId } from "@j3-bots/contracts";
import { createI18n } from "@j3-bots/i18n";
import {
  type PageMenuItem,
  type PageMenuParams,
  type PageMenuTab,
  pageMenu,
} from "./contextMenu.ts";

const i18n = createI18n("en");

const NOTHING: PageMenuParams = {
  pageURL: "https://example.com/",
  linkURL: "",
  linkText: "",
  srcURL: "",
  mediaType: "none",
  isEditable: false,
  selectionText: "",
  misspelledWord: "",
  dictionarySuggestions: [],
  editFlags: {
    canUndo: false,
    canRedo: false,
    canCut: false,
    canCopy: false,
    canPaste: false,
    canDelete: false,
    canSelectAll: false,
    canEditRichly: false,
  },
};

const SCOUT = { id: BotId.make("bot-scout"), name: "Scout" };
const SHARED: PageMenuTab = {
  private: false,
  canGoBack: true,
  canGoForward: false,
  searchEngine: "Google",
  translation: null,
  askable: SCOUT,
};

const labels = (items: ReadonlyArray<PageMenuItem>) =>
  items.map((item) => (item._tag === "separator" ? "—" : item.label));

describe("the page's menu", () => {
  it("offers a link's actions, and the bot on the tab to ask", () => {
    const items = pageMenu({ ...NOTHING, linkURL: "https://example.com/a" }, SHARED, i18n);
    assert.deepStrictEqual(labels(items), [
      "Open link in new tab",
      "Open link in private tab",
      "—",
      "Download linked file",
      "Copy link",
      "Ask Scout about this link",
      "—",
      "Inspect",
    ]);
    const copy = items.find((item) => item._tag === "item" && item.label === "Copy link");
    assert.deepStrictEqual(copy?._tag === "item" ? copy.action : null, {
      _tag: "copyText",
      text: "https://example.com/a",
    });
  });

  it("asks no bot from a private tab, nor with no bot to ask, opens its links privately and learns no word", () => {
    const link = { ...NOTHING, linkURL: "https://example.com/a" };
    const inPrivate = pageMenu(link, { ...SHARED, private: true }, i18n);
    assert.deepStrictEqual(labels(inPrivate), [
      "Open link in new tab",
      "—",
      "Download linked file",
      "Copy link",
      "—",
      "Inspect",
    ]);
    const open = inPrivate[0];
    assert.deepStrictEqual(open?._tag === "item" ? open.action : null, {
      _tag: "open",
      url: "https://example.com/a",
      private: true,
    });
    const alone = pageMenu(link, { ...SHARED, askable: null }, i18n);
    assert.notInclude(labels(alone).join(" "), "Ask");
    const field = { ...NOTHING, isEditable: true, misspelledWord: "gardne" };
    assert.notInclude(
      labels(pageMenu(field, { ...SHARED, private: true }, i18n)),
      "Add to dictionary",
    );
  });

  it("offers the page's own actions for a link the browser would not open, and asking about the page", () => {
    const items = pageMenu({ ...NOTHING, linkURL: "file:///etc/hosts" }, SHARED, i18n);
    assert.deepStrictEqual(labels(items), [
      "Back",
      "Forward",
      "Reload",
      "—",
      "Save as…",
      "Save as PDF…",
      "Print…",
      "—",
      "View page source",
      "—",
      "Ask Scout about this page",
      "—",
      "Inspect",
    ]);
    const ask = items.find((item) => item._tag === "item" && item.label.startsWith("Ask"));
    assert.deepStrictEqual(ask?._tag === "item" ? ask : null, {
      _tag: "item",
      label: "Ask Scout about this page",
      action: { _tag: "ask", bot: SCOUT, about: { _tag: "page" } },
      enabled: true,
    });
    const inPrivate = pageMenu(NOTHING, { ...SHARED, private: true }, i18n);
    assert.notInclude(labels(inPrivate).join(" "), "Ask");
  });

  it("shows the source of a website's page only", () => {
    const sourceOf = (pageURL: string) =>
      pageMenu({ ...NOTHING, pageURL }, SHARED, i18n).find(
        (item) => item._tag === "item" && item.action._tag === "viewSource",
      );
    assert.deepStrictEqual(sourceOf("https://example.com/a"), {
      _tag: "item",
      label: "View page source",
      action: { _tag: "viewSource" },
      enabled: true,
    });
    for (const pageURL of ["about:blank", "data:text/html,a", "view-source:https://example.com/"]) {
      const item = sourceOf(pageURL);
      assert.isFalse(item?._tag === "item" && item.enabled, pageURL);
    }
  });

  it("offers to translate the page after Print, or to add a translator, where an extension may", () => {
    const afterPrint = (translation: PageMenuTab["translation"]) => {
      const shown = labels(pageMenu(NOTHING, { ...SHARED, translation }, i18n));
      return shown[shown.indexOf("Print…") + 1];
    };
    assert.strictEqual(afterPrint("translate"), "Translate this page");
    assert.strictEqual(afterPrint("addTranslator"), "Add a translator…");
    assert.strictEqual(afterPrint(null), "—");
    const onLink = pageMenu(
      { ...NOTHING, linkURL: "https://example.com/a" },
      { ...SHARED, translation: "translate" },
      i18n,
    );
    assert.notInclude(labels(onLink).join(" "), "Translat");
  });

  it("puts the spelling suggestions first in a field, then its edits as it allows them", () => {
    const items = pageMenu(
      {
        ...NOTHING,
        isEditable: true,
        misspelledWord: "gardne",
        dictionarySuggestions: ["garden", "gardens"],
        editFlags: { ...NOTHING.editFlags, canPaste: true, canSelectAll: true },
      },
      SHARED,
      i18n,
    );
    assert.deepStrictEqual(labels(items), [
      "garden",
      "gardens",
      "Add to dictionary",
      "—",
      "Undo",
      "Redo",
      "—",
      "Cut",
      "Copy",
      "Paste",
      "Paste as plain text",
      "Select all",
      "—",
      "Inspect",
    ]);
    const enabled = items.flatMap((item) =>
      item._tag === "item" && item.enabled ? [item.label] : [],
    );
    assert.deepStrictEqual(enabled, [
      "garden",
      "gardens",
      "Add to dictionary",
      "Paste",
      "Paste as plain text",
      "Select all",
      "Inspect",
    ]);
  });

  it("says when the spell checker has no suggestion", () => {
    const items = pageMenu({ ...NOTHING, isEditable: true, misspelledWord: "qzxv" }, SHARED, i18n);
    assert.deepStrictEqual(items[0], { _tag: "note", label: "No spelling suggestions" });
  });

  it("searches for a selection, quoting the start of a long one", () => {
    const text = "A selection long enough that its label quotes only the start of it";
    const items = pageMenu({ ...NOTHING, selectionText: text }, SHARED, i18n);
    assert.deepStrictEqual(labels(items), [
      "Copy",
      "Search Google for “A selection long enough that it…”",
      "Ask Scout about this",
      "—",
      "Inspect",
    ]);
    const search = items[1];
    assert.deepStrictEqual(search?._tag === "item" ? search.action : null, {
      _tag: "search",
      text,
    });
  });

  it("puts a video in picture in picture, instead of the page's own actions", () => {
    const items = pageMenu({ ...NOTHING, mediaType: "video" }, SHARED, i18n);
    assert.deepStrictEqual(labels(items), ["Picture in picture", "—", "Inspect"]);
    const first = items[0];
    assert.deepStrictEqual(first?._tag === "item" ? first.action : null, {
      _tag: "pictureInPicture",
    });
  });
});
