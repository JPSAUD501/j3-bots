// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserAskable } from "@j3-bots/desktop-bridge";
import type { I18n } from "@j3-bots/i18n";
import type { ContextMenuParams } from "electron";
import { pageMayGo } from "./policy.ts";

// The menu a right-click opens in a tab's page, as an ordinary browser's:
// what it offers for the link, the image, the selection or the field under
// the pointer, and for the page itself when none is. A bot's actions never
// open it: the app shows it only for the person's own click (`app.ts`).

/** What the person asks a bot about from the menu. */
export type MenuAsked =
  | { readonly _tag: "page" }
  | { readonly _tag: "link"; readonly url: string; readonly text: string }
  | { readonly _tag: "image"; readonly url: string }
  | { readonly _tag: "selection"; readonly text: string };

/** What an item of the menu does. */
export type PageAction =
  | { readonly _tag: "open"; readonly url: string; readonly private: boolean }
  | { readonly _tag: "copyText"; readonly text: string }
  | { readonly _tag: "download"; readonly url: string }
  | { readonly _tag: "copyImage" }
  | { readonly _tag: "pictureInPicture" }
  | {
      readonly _tag: "edit";
      readonly edit: "undo" | "redo" | "cut" | "copy" | "paste" | "pasteAsText" | "selectAll";
    }
  | { readonly _tag: "replaceMisspelling"; readonly word: string }
  | { readonly _tag: "learnWord"; readonly word: string }
  | { readonly _tag: "search"; readonly text: string }
  | { readonly _tag: "back" }
  | { readonly _tag: "forward" }
  | { readonly _tag: "reload" }
  | { readonly _tag: "savePage" }
  | { readonly _tag: "viewSource" }
  | { readonly _tag: "savePdf" }
  | { readonly _tag: "print" }
  | { readonly _tag: "translate" }
  /** The developer tools, on the element under the pointer. */
  | { readonly _tag: "inspect" }
  | { readonly _tag: "ask"; readonly bot: BrowserAskable; readonly about: MenuAsked };

export type PageMenuItem =
  | {
      readonly _tag: "item";
      readonly label: string;
      readonly action: PageAction;
      readonly enabled: boolean;
    }
  /** A line that does nothing, as "No spelling suggestions". */
  | { readonly _tag: "note"; readonly label: string }
  | { readonly _tag: "separator" };

/** What the page says of the point the person right-clicked. */
export type PageMenuParams = Pick<
  ContextMenuParams,
  | "pageURL"
  | "linkURL"
  | "linkText"
  | "srcURL"
  | "mediaType"
  | "isEditable"
  | "selectionText"
  | "misspelledWord"
  | "dictionarySuggestions"
  | "editFlags"
>;

/** What the menu knows of the tab. */
export interface PageMenuTab {
  readonly private: boolean;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  /** The name of the engine a selection is searched with: the address bar's default. */
  readonly searchEngine: string;
  /**
   * The row for translating the page, where an extension may (a web page's,
   * outside a private tab, where extensions run): Translate this page with a
   * translator added, Add a translator… with none, or no row.
   */
  readonly translation: "translate" | "addTranslator" | null;
  /** The bot to ask: the one on the tab, else the one whose conversation was open last. */
  readonly askable: BrowserAskable | null;
}

/** How many of the spell checker's suggestions the menu lists. */
const SUGGESTIONS_SHOWN = 5;
/** How much of a selection an item's label quotes. */
const QUOTED = 32;

const quoted = (text: string) => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length <= QUOTED ? line : `${line.slice(0, QUOTED - 1).trimEnd()}…`;
};

/** Leaves no separator at either end, nor two together. */
const tidy = (items: ReadonlyArray<PageMenuItem>): ReadonlyArray<PageMenuItem> => {
  const kept: Array<PageMenuItem> = [];
  for (const item of items) {
    if (item._tag === "separator" && (kept.at(-1)?._tag ?? "separator") === "separator") continue;
    kept.push(item);
  }
  if (kept.at(-1)?._tag === "separator") kept.pop();
  return kept;
};

/** The menu for a right-click at `params` in `tab`'s page. */
export const pageMenu = (
  params: PageMenuParams,
  tab: PageMenuTab,
  { t }: I18n,
): ReadonlyArray<PageMenuItem> => {
  const items: Array<PageMenuItem> = [];
  const item = (label: string, action: PageAction, enabled = true) =>
    items.push({ _tag: "item", label, action, enabled });
  const separator = () => items.push({ _tag: "separator" });
  // A private tab's page is no bot's to see, even handed over.
  const ask = (label: string, about: MenuAsked) => {
    if (tab.askable !== null && !tab.private) item(label, { _tag: "ask", bot: tab.askable, about });
  };
  const name = tab.askable?.name ?? "";

  const misspelled = params.isEditable ? params.misspelledWord : "";
  if (misspelled !== "") {
    const suggestions = params.dictionarySuggestions.slice(0, SUGGESTIONS_SHOWN);
    for (const word of suggestions) item(word, { _tag: "replaceMisspelling", word });
    if (suggestions.length === 0) {
      items.push({ _tag: "note", label: t("desktopBrowser.inPage.noSuggestions") });
    }
    // A word learned goes into a dictionary on disk, past what a private tab may leave behind.
    if (!tab.private) {
      item(t("desktopBrowser.inPage.addToDictionary"), { _tag: "learnWord", word: misspelled });
    }
    separator();
  }

  const link = pageMayGo(params.linkURL) ? params.linkURL : "";
  if (link !== "") {
    item(t("desktopBrowser.inPage.openLink"), { _tag: "open", url: link, private: tab.private });
    if (!tab.private) {
      item(t("desktopBrowser.inPage.openLinkPrivate"), { _tag: "open", url: link, private: true });
    }
    separator();
    item(t("desktopBrowser.inPage.downloadLink"), { _tag: "download", url: link });
    item(t("desktopBrowser.inPage.copyLink"), { _tag: "copyText", text: link });
    ask(t("desktopBrowser.inPage.askLink", { name }), {
      _tag: "link",
      url: link,
      text: params.linkText,
    });
    separator();
  }

  const image = params.mediaType === "image" && pageMayGo(params.srcURL) ? params.srcURL : "";
  if (image !== "") {
    item(t("desktopBrowser.inPage.openImage"), { _tag: "open", url: image, private: tab.private });
    item(t("desktopBrowser.inPage.downloadImage"), { _tag: "download", url: image });
    item(t("desktopBrowser.inPage.copyImage"), { _tag: "copyImage" });
    item(t("desktopBrowser.inPage.copyImageAddress"), { _tag: "copyText", text: image });
    ask(t("desktopBrowser.inPage.askImage", { name }), { _tag: "image", url: image });
    separator();
  }

  // As Chromium's for a video: its own controls are on it, and the window it can go in is not.
  const video = params.mediaType === "video";
  if (video) {
    item(t("desktopBrowser.inPage.pictureInPicture"), { _tag: "pictureInPicture" });
    separator();
  }

  const selection = params.selectionText.trim();
  if (selection !== "") {
    // A field's own Copy is with its other edits, below.
    if (!params.isEditable) item(t("desktopBrowser.inPage.copy"), { _tag: "edit", edit: "copy" });
    item(t("desktopBrowser.inPage.search", { text: quoted(selection), engine: tab.searchEngine }), {
      _tag: "search",
      text: selection,
    });
    ask(t("desktopBrowser.inPage.askSelection", { name }), {
      _tag: "selection",
      text: selection,
    });
    separator();
  }

  if (params.isEditable) {
    const can = params.editFlags;
    item(t("desktopBrowser.inPage.undo"), { _tag: "edit", edit: "undo" }, can.canUndo);
    item(t("desktopBrowser.inPage.redo"), { _tag: "edit", edit: "redo" }, can.canRedo);
    separator();
    item(t("desktopBrowser.inPage.cut"), { _tag: "edit", edit: "cut" }, can.canCut);
    item(t("desktopBrowser.inPage.copy"), { _tag: "edit", edit: "copy" }, can.canCopy);
    item(t("desktopBrowser.inPage.paste"), { _tag: "edit", edit: "paste" }, can.canPaste);
    item(
      t("desktopBrowser.inPage.pasteAsText"),
      { _tag: "edit", edit: "pasteAsText" },
      can.canPaste,
    );
    item(
      t("desktopBrowser.inPage.selectAll"),
      { _tag: "edit", edit: "selectAll" },
      can.canSelectAll,
    );
  }

  if (link === "" && image === "" && !video && selection === "" && !params.isEditable) {
    item(t("desktopBrowser.back"), { _tag: "back" }, tab.canGoBack);
    item(t("desktopBrowser.forward"), { _tag: "forward" }, tab.canGoForward);
    item(t("desktopBrowser.reload"), { _tag: "reload" });
    separator();
    item(t("desktopBrowser.inPage.savePage"), { _tag: "savePage" });
    item(t("desktopBrowser.inPage.savePdf"), { _tag: "savePdf" });
    item(t("desktopBrowser.inPage.print"), { _tag: "print" });
    if (tab.translation !== null)
      item(t(`desktopBrowser.inPage.${tab.translation}`), { _tag: "translate" });
    separator();
    item(
      t("desktopBrowser.inPage.viewSource"),
      { _tag: "viewSource" },
      pageMayGo(`view-source:${params.pageURL}`),
    );
    separator();
    ask(t("desktopBrowser.inPage.askPage", { name }), { _tag: "page" });
  }
  // Last in every menu, as in Chrome's.
  separator();
  item(t("desktopBrowser.inPage.inspect"), { _tag: "inspect" });
  return tidy(items);
};
