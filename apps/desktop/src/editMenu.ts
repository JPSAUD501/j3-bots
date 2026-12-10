// SPDX-License-Identifier: AGPL-3.0-or-later
import type { I18n } from "@j3-bots/i18n";
import type { ContextMenuParams } from "electron";
import { externalUrl } from "./navigation.ts";

// The rows a right-click offers wherever the person types or selects text, as
// Chrome's: the spell checker's corrections for a misspelled word, and a
// field's edits. A browser tab's menu (`browser/contextMenu.ts`) puts its own
// rows around them; the app's own pages (`appFields.ts`) offer them alone,
// with Copy for a selection and Copy link for a link.

/** What a row of a field's or a selection's menu does. */
export type EditAction =
  | {
      readonly _tag: "edit";
      readonly edit: "undo" | "redo" | "cut" | "copy" | "paste" | "pasteAsText" | "selectAll";
    }
  | { readonly _tag: "replaceMisspelling"; readonly word: string }
  /** Adds `word` to the spell checker's dictionary, which keeps it on disk. */
  | { readonly _tag: "learnWord"; readonly word: string }
  | { readonly _tag: "copyText"; readonly text: string };

/** A row of a menu whose items do an `Action`. */
export type MenuLeaf<Action> =
  | {
      readonly _tag: "item";
      readonly label: string;
      readonly action: Action;
      readonly enabled: boolean;
      /** A row that is on or off, as a video's Loop: which it is now. */
      readonly checked?: boolean;
    }
  /** A line that does nothing, as "No spelling suggestions". */
  | { readonly _tag: "note"; readonly label: string }
  | { readonly _tag: "separator" };

/** What the page says of a right-click in a field. */
export type FieldMenuParams = Pick<
  ContextMenuParams,
  "isEditable" | "misspelledWord" | "dictionarySuggestions" | "editFlags"
>;

/** How many of the spell checker's suggestions a menu lists. */
const SUGGESTIONS_SHOWN = 5;

const item = (label: string, action: EditAction, enabled = true): MenuLeaf<EditAction> => ({
  _tag: "item",
  label,
  action,
  enabled,
});

/** Leaves no separator at either end, nor two together. */
export const tidy = <Item extends { readonly _tag: string }>(
  items: ReadonlyArray<Item>,
): ReadonlyArray<Item> => {
  const kept: Array<Item> = [];
  for (const each of items) {
    if (each._tag === "separator" && (kept.at(-1)?._tag ?? "separator") === "separator") continue;
    kept.push(each);
  }
  if (kept.at(-1)?._tag === "separator") kept.pop();
  return kept;
};

/**
 * The corrections for the misspelled word under the pointer, if there is one:
 * the spell checker's first suggestions, or a note that it has none, then Add
 * to dictionary where `learn`. Chromium names a misspelled word only where it
 * checks spelling, so a field with `spellcheck="false"` has none. Its
 * `spellcheckEnabled` cannot tell instead: it is false in a spell-checked
 * `contenteditable`, as the composer, which still names its misspelled words
 * (Verified, Electron 44.11.6).
 */
export const correctionRows = (
  params: FieldMenuParams,
  { learn }: { readonly learn: boolean },
  { t }: I18n,
): ReadonlyArray<MenuLeaf<EditAction>> => {
  const misspelled = params.isEditable ? params.misspelledWord : "";
  if (misspelled === "") return [];
  const suggestions = params.dictionarySuggestions.slice(0, SUGGESTIONS_SHOWN);
  const rows: Array<MenuLeaf<EditAction>> =
    suggestions.length === 0
      ? [{ _tag: "note", label: t("desktopBrowser.inPage.noSuggestions") }]
      : suggestions.map((word) => item(word, { _tag: "replaceMisspelling", word }));
  if (learn) {
    rows.push(
      item(t("desktopBrowser.inPage.addToDictionary"), { _tag: "learnWord", word: misspelled }),
    );
  }
  return rows;
};

/** A field's edits, each on where the field can do it now. None outside a field. */
export const editRows = (
  params: FieldMenuParams,
  { t }: I18n,
): ReadonlyArray<MenuLeaf<EditAction>> => {
  if (!params.isEditable) return [];
  const can = params.editFlags;
  return [
    item(t("desktopBrowser.inPage.undo"), { _tag: "edit", edit: "undo" }, can.canUndo),
    item(t("desktopBrowser.inPage.redo"), { _tag: "edit", edit: "redo" }, can.canRedo),
    { _tag: "separator" },
    item(t("desktopBrowser.inPage.cut"), { _tag: "edit", edit: "cut" }, can.canCut),
    item(t("desktopBrowser.inPage.copy"), { _tag: "edit", edit: "copy" }, can.canCopy),
    item(t("desktopBrowser.inPage.paste"), { _tag: "edit", edit: "paste" }, can.canPaste),
    item(
      t("desktopBrowser.inPage.pasteAsText"),
      { _tag: "edit", edit: "pasteAsText" },
      can.canPaste,
    ),
    item(
      t("desktopBrowser.inPage.selectAll"),
      { _tag: "edit", edit: "selectAll" },
      can.canSelectAll,
    ),
  ];
};

/** What the page says of a right-click in one of the app's own pages. */
export type AppMenuParams = FieldMenuParams & Pick<ContextMenuParams, "linkURL" | "selectionText">;

/**
 * The menu for a right-click at `params` in one of the app's own pages: a
 * misspelled word's corrections, Copy link for a link that leaves the app,
 * Copy for a selection outside a field, and a field's edits. Empty where none
 * applies, and the page then shows no menu.
 */
export const appMenu = (params: AppMenuParams, i18n: I18n): ReadonlyArray<MenuLeaf<EditAction>> => {
  const { t } = i18n;
  const rows: Array<MenuLeaf<EditAction>> = [
    ...correctionRows(params, { learn: true }, i18n),
    { _tag: "separator" },
  ];
  // A link to one of the app's own pages has no address worth copying.
  const link = externalUrl(params.linkURL);
  if (link !== null) {
    rows.push(item(t("desktopBrowser.inPage.copyLink"), { _tag: "copyText", text: link }));
    rows.push({ _tag: "separator" });
  }
  // A field's own Copy is with its other edits.
  if (!params.isEditable && params.selectionText.trim() !== "") {
    rows.push(item(t("desktopBrowser.inPage.copy"), { _tag: "edit", edit: "copy" }));
    rows.push({ _tag: "separator" });
  }
  rows.push(...editRows(params, i18n));
  return tidy(rows);
};
