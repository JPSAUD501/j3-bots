// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { createI18n } from "@j3-bots/i18n";
import { type AppMenuParams, appMenu, type EditAction, type MenuLeaf } from "./editMenu.ts";

const i18n = createI18n("en");

const NOTHING: AppMenuParams = {
  linkURL: "",
  selectionText: "",
  isEditable: false,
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

/** Each row as the menu shows it, a separator as a dash, and a row it greys out in brackets. */
const shown = (rows: ReadonlyArray<MenuLeaf<EditAction>>) =>
  rows.map((row) =>
    row._tag === "separator"
      ? "—"
      : row._tag === "item" && row.enabled
        ? row.label
        : `[${row.label}]`,
  );

describe("the menu of the app's own pages", () => {
  it("corrects a misspelled word in a field, then offers the field's edits as it allows them", () => {
    const rows = appMenu(
      {
        ...NOTHING,
        isEditable: true,
        misspelledWord: "gardne",
        dictionarySuggestions: ["garden", "gardens", "garner", "gardena", "darned", "grade"],
        editFlags: { ...NOTHING.editFlags, canPaste: true, canSelectAll: true },
      },
      i18n,
    );
    assert.deepStrictEqual(shown(rows), [
      "garden",
      "gardens",
      "garner",
      "gardena",
      "darned",
      "Add to dictionary",
      "—",
      "[Undo]",
      "[Redo]",
      "—",
      "[Cut]",
      "[Copy]",
      "Paste",
      "Paste as plain text",
      "Select all",
    ]);
    assert.deepStrictEqual(
      rows.flatMap((row) => (row._tag === "item" ? [row.action] : [])).slice(0, 6),
      [
        ...["garden", "gardens", "garner", "gardena", "darned"].map((word): EditAction => ({
          _tag: "replaceMisspelling",
          word,
        })),
        { _tag: "learnWord", word: "gardne" },
      ],
    );
  });

  it("says a misspelled word has no suggestions", () => {
    const field = { ...NOTHING, isEditable: true, misspelledWord: "qzxv" };
    assert.deepStrictEqual(shown(appMenu(field, i18n)).slice(0, 3), [
      "[No spelling suggestions]",
      "Add to dictionary",
      "—",
    ]);
  });

  it("copies a selection or a link that leaves the app, and shows nothing elsewhere", () => {
    assert.deepStrictEqual(
      appMenu({ ...NOTHING, linkURL: "https://example.com/a", selectionText: "the words" }, i18n),
      [
        {
          _tag: "item",
          label: "Copy link",
          action: { _tag: "copyText", text: "https://example.com/a" },
          enabled: true,
        },
        { _tag: "separator" },
        { _tag: "item", label: "Copy", action: { _tag: "edit", edit: "copy" }, enabled: true },
      ],
    );
    // A link to one of the app's own pages has no address worth copying.
    assert.deepStrictEqual(appMenu({ ...NOTHING, linkURL: "j3bots://app/bots/scout" }, i18n), []);
    assert.deepStrictEqual(appMenu({ ...NOTHING, selectionText: "  " }, i18n), []);
  });
});
