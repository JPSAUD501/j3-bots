// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { BotId } from "@j3-bots/contracts";
import { createI18n } from "@j3-bots/i18n";
import {
  type PageMenuItem,
  type PageMenuParams,
  type PageMenuSystem,
  type PageMenuTab,
  pageMenu as menuOf,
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
  mediaFlags: {
    inError: false,
    isPaused: true,
    isMuted: false,
    canSave: false,
    hasAudio: false,
    isLooping: false,
    isControlsVisible: false,
    canToggleControls: false,
    canPrint: false,
    canShowPictureInPicture: false,
    isShowingPictureInPicture: false,
    canRotate: false,
    canLoop: false,
  },
  spellcheckEnabled: false,
};

const SCOUT = { id: BotId.make("bot-scout"), name: "Scout" };
const SHARED: PageMenuTab = {
  private: false,
  canGoBack: true,
  canGoForward: false,
  searchEngine: "Google",
  translation: null,
  askable: SCOUT,
  topFrame: true,
};

const LINUX: PageMenuSystem = {
  platform: "linux",
  emoji: false,
  spelling: { languages: ["en"] },
  writingDirection: null,
};

const pageMenu = (params: PageMenuParams, tab: PageMenuTab, i18n: ReturnType<typeof createI18n>) =>
  menuOf(params, tab, LINUX, i18n);

const labels = (items: ReadonlyArray<PageMenuItem>) =>
  items.map((item) => (item._tag === "separator" ? "—" : item.label));

/** A row's label and whether it is on, for a row that is on or off. */
const checks = (items: ReadonlyArray<PageMenuItem>) =>
  items.flatMap((item) =>
    item._tag === "item" && item.checked !== undefined ? [[item.label, item.checked]] : [],
  );

describe("the page's menu", () => {
  it("offers a link's actions, and the bot on the tab to ask", () => {
    const items = pageMenu(
      { ...NOTHING, linkURL: "https://example.com/a", linkText: "  The\n  example " },
      SHARED,
      i18n,
    );
    assert.deepStrictEqual(labels(items), [
      "Open link in new tab",
      "Open link in new window",
      "Open link in new window",
      "Open link in private window",
      "—",
      "Save link as…",
      "Copy link",
      "Copy link text",
      "Ask Scout about this link",
      "—",
      "Inspect",
    ]);
    const actionOf = (label: string) => {
      const found = items.find((item) => item._tag === "item" && item.label === label);
      return found?._tag === "item" ? found.action : null;
    };
    assert.deepStrictEqual(actionOf("Copy link"), {
      _tag: "copyText",
      text: "https://example.com/a",
    });
    assert.deepStrictEqual(actionOf("Copy link text"), { _tag: "copyText", text: "The example" });
  });

  it("asks no bot from a private window, nor with no bot to ask, opens its links in it and learns no word", () => {
    const link = { ...NOTHING, linkURL: "https://example.com/a" };
    const inPrivate = pageMenu(link, { ...SHARED, private: true }, i18n);
    assert.deepStrictEqual(labels(inPrivate), [
      "Open link in new tab",
      "Open link in new window",
      "—",
      "Save link as…",
      "Copy link",
      "—",
      "Inspect",
    ]);
    const open = inPrivate[0];
    assert.deepStrictEqual(open?._tag === "item" ? open.action : null, {
      _tag: "open",
      url: "https://example.com/a",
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
      "Copy link to highlight",
      "Search Google for “A selection long enough that it…”",
      "Ask Scout about this",
      "—",
      "Inspect",
    ]);
    const search = items[2];
    assert.deepStrictEqual(search?._tag === "item" ? search.action : null, {
      _tag: "search",
      text,
    });
  });

  it("links to a highlight only of the page itself, not of a frame inside it", () => {
    const selected = { ...NOTHING, selectionText: "words" };
    assert.include(labels(pageMenu(selected, SHARED, i18n)), "Copy link to highlight");
    assert.notInclude(
      labels(pageMenu(selected, { ...SHARED, topFrame: false }, i18n)),
      "Copy link to highlight",
    );
  });

  it("offers a video's loop, controls, file and picture in picture as its flags allow, instead of the page's own actions", () => {
    const flags = {
      ...NOTHING.mediaFlags,
      canLoop: true,
      isLooping: true,
      canToggleControls: true,
      canSave: true,
      canShowPictureInPicture: true,
    };
    const items = pageMenu(
      { ...NOTHING, mediaType: "video", srcURL: "https://example.com/v.mp4", mediaFlags: flags },
      SHARED,
      i18n,
    );
    assert.deepStrictEqual(labels(items), [
      "Loop",
      "Show controls",
      "—",
      "Open video in new tab",
      "Save video as…",
      "Copy video address",
      "—",
      "Picture in picture",
      "—",
      "Inspect",
    ]);
    assert.deepStrictEqual(checks(items), [
      ["Loop", true],
      ["Show controls", false],
      ["Picture in picture", false],
    ]);
    // A stream the page feeds itself has no file to open or save.
    const streamed = pageMenu(
      { ...NOTHING, mediaType: "video", srcURL: "blob:https://example.com/1", mediaFlags: flags },
      SHARED,
      i18n,
    );
    assert.deepStrictEqual(labels(streamed), [
      "Loop",
      "Show controls",
      "—",
      "Picture in picture",
      "—",
      "Inspect",
    ]);
  });

  it("checks spelling in the languages a field's menu turns on and off, but from a private tab", () => {
    const field = { ...NOTHING, isEditable: true, spellcheckEnabled: true };
    const items = pageMenu(field, SHARED, i18n);
    const spelling = items.find((item) => item._tag === "submenu");
    assert.deepStrictEqual(
      spelling?._tag === "submenu"
        ? spelling.items.map((item) =>
            item._tag === "item" ? [item.label, item.checked ?? null, item.action] : item._tag,
          )
        : null,
      [
        ["English", true, { _tag: "spellLanguage", language: "en", on: false }],
        ["Português (Brasil)", false, { _tag: "spellLanguage", language: "pt-BR", on: true }],
        "separator",
        ["Language settings", null, { _tag: "spellSettings" }],
      ],
    );
    assert.notInclude(labels(pageMenu(field, { ...SHARED, private: true }, i18n)), "Spell check");
    // A field that checks no spelling has no spelling rows.
    assert.notInclude(
      labels(pageMenu({ ...field, spellcheckEnabled: false }, SHARED, i18n)),
      "Spell check",
    );
  });

  it("follows the system: the emoji picker first on Windows, and a Mac's own spelling and writing direction", () => {
    const field = { ...NOTHING, isEditable: true, spellcheckEnabled: true };
    const windows = menuOf(field, SHARED, { ...LINUX, platform: "win32", emoji: true }, i18n);
    assert.strictEqual(labels(windows)[0], "Emoji");
    const mac = menuOf(
      field,
      SHARED,
      { platform: "darwin", emoji: true, spelling: { languages: [] }, writingDirection: "rtl" },
      i18n,
    );
    assert.deepStrictEqual(labels(mac).slice(-5), [
      "Spelling and Grammar",
      "Writing Direction",
      "Emoji & Symbols",
      "—",
      "Inspect",
    ]);
    const submenus = mac.flatMap((item) => (item._tag === "submenu" ? [checks(item.items)] : []));
    assert.deepStrictEqual(submenus, [
      [["Check Spelling While Typing", false]],
      [
        ["Default", false],
        ["Left to Right", false],
        ["Right to Left", true],
      ],
    ]);
  });
});
