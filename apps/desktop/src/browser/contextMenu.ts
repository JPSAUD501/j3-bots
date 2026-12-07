// SPDX-License-Identifier: AGPL-3.0-or-later
import { LANGUAGES, type Language } from "@j3-bots/contracts";
import type { BrowserAskable } from "@j3-bots/desktop-bridge";
import { type I18n, LANGUAGE_NAMES } from "@j3-bots/i18n";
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

/** The way text runs in a field, as the person sets it for the field under the pointer. */
export type WritingDirection = "default" | "ltr" | "rtl";

/** What an item of the menu does. */
export type PageAction =
  /** A new tab behind the person's, beside it in its window. */
  | { readonly _tag: "open"; readonly url: string }
  /** A new window of the tab's kind, in front. */
  | { readonly _tag: "openWindow"; readonly url: string }
  /** A new tab in front in the private window used last, or in a new one. */
  | { readonly _tag: "openPrivate"; readonly url: string }
  | { readonly _tag: "copyText"; readonly text: string }
  /** A link to the page that shows the selection highlighted when it opens (a text fragment). */
  | { readonly _tag: "copyHighlight" }
  /** Downloads `url`, asking where to save it first. */
  | { readonly _tag: "saveAs"; readonly url: string }
  | { readonly _tag: "copyImage" }
  /** The image under the pointer, searched for with Google Lens in a new tab. */
  | { readonly _tag: "searchImage"; readonly url: string }
  | { readonly _tag: "pictureInPicture" }
  /** Turns the audio or video under the pointer's loop, or its own controls, on or off. */
  | { readonly _tag: "media"; readonly toggle: "loop" | "controls" }
  /** The system's emoji picker, for the field the person is in. */
  | { readonly _tag: "emoji" }
  | { readonly _tag: "writingDirection"; readonly direction: WritingDirection }
  /** Checks spelling in `language` too, or no longer. */
  | { readonly _tag: "spellLanguage"; readonly language: Language; readonly on: boolean }
  /** Checks spelling as the person types, or not: on a Mac, which finds the language itself. */
  | { readonly _tag: "spellCheck"; readonly on: boolean }
  /** Settings, where the languages spelling is checked in are chosen. */
  | { readonly _tag: "spellSettings" }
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

/** A row of the menu, or of one of its submenus. */
export type PageMenuLeaf =
  | {
      readonly _tag: "item";
      readonly label: string;
      readonly action: PageAction;
      readonly enabled: boolean;
      /** A row that is on or off, as a video's Loop: which it is now. */
      readonly checked?: boolean;
    }
  /** A line that does nothing, as "No spelling suggestions". */
  | { readonly _tag: "note"; readonly label: string }
  | { readonly _tag: "separator" };

export type PageMenuItem =
  | PageMenuLeaf
  /** A row that opens a menu of its own beside it, as Spell check. */
  | {
      readonly _tag: "submenu";
      readonly label: string;
      readonly items: ReadonlyArray<PageMenuLeaf>;
    };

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
  | "mediaFlags"
  | "spellcheckEnabled"
>;

/** Where spelling is checked, as the menu of a field offers to change it. */
interface PageMenuSpelling {
  /**
   * The languages it is checked in now; none while it is off. A Mac's own
   * checker finds the language by itself: the menu only turns it on or off.
   */
  readonly languages: ReadonlyArray<Language>;
}

/** What the menu knows of the tab. */
export interface PageMenuTab {
  /** In a private window. */
  readonly private: boolean;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  /** The name of the engine a selection is searched with: the address bar's default. */
  readonly searchEngine: string;
  /**
   * The row for translating the page, where an extension may (a web page's,
   * outside a private window, where extensions run): Translate this page with a
   * translator added, Add a translator… with none, or no row.
   */
  readonly translation: "translate" | "addTranslator" | null;
  /** The bot to ask: the one on the tab, else the one whose conversation was open last. */
  readonly askable: BrowserAskable | null;
  /** The right-click is in the page's own frame, not in a frame inside it: a link to a highlight is the page's. */
  readonly topFrame: boolean;
}

/** What the menu knows of the system the browser runs on. */
export interface PageMenuSystem {
  readonly platform: "darwin" | "win32" | "linux";
  /** The system has an emoji picker the app can open (`app.isEmojiPanelSupported`). */
  readonly emoji: boolean;
  readonly spelling: PageMenuSpelling;
  /**
   * The way text runs in the field under the pointer, on a Mac, where a
   * field's menu sets it, as Chrome's does there; `null` elsewhere.
   */
  readonly writingDirection: WritingDirection | null;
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
const tidy = <Item extends PageMenuItem>(items: ReadonlyArray<Item>): ReadonlyArray<Item> => {
  const kept: Array<Item> = [];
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
  system: PageMenuSystem,
  { t }: I18n,
): ReadonlyArray<PageMenuItem> => {
  const items: Array<PageMenuItem> = [];
  const leaf = (
    label: string,
    action: PageAction,
    enabled = true,
    checked?: boolean,
  ): PageMenuLeaf =>
    checked === undefined
      ? { _tag: "item", label, action, enabled }
      : { _tag: "item", label, action, enabled, checked };
  const item = (label: string, action: PageAction, enabled = true, checked?: boolean) =>
    items.push(leaf(label, action, enabled, checked));
  const separator = () => items.push({ _tag: "separator" });
  const submenu = (label: string, rows: ReadonlyArray<PageMenuLeaf>) =>
    items.push({ _tag: "submenu", label, items: tidy(rows) });
  // A private window's page is no bot's to see, even handed over.
  const ask = (label: string, about: MenuAsked) => {
    if (tab.askable !== null && !tab.private) item(label, { _tag: "ask", bot: tab.askable, about });
  };
  const name = tab.askable?.name ?? "";

  // On Windows, as Chrome's, the system's emoji picker leads a field's menu.
  const emoji = params.isEditable && system.emoji;
  if (emoji && system.platform === "win32") {
    item(t("desktopBrowser.inPage.emoji"), { _tag: "emoji" });
    separator();
  }

  const misspelled = params.isEditable ? params.misspelledWord : "";
  if (misspelled !== "") {
    const suggestions = params.dictionarySuggestions.slice(0, SUGGESTIONS_SHOWN);
    for (const word of suggestions) item(word, { _tag: "replaceMisspelling", word });
    if (suggestions.length === 0) {
      items.push({ _tag: "note", label: t("desktopBrowser.inPage.noSuggestions") });
    }
    // A word learned goes into a dictionary on disk, past what a private window may leave behind.
    if (!tab.private) {
      item(t("desktopBrowser.inPage.addToDictionary"), { _tag: "learnWord", word: misspelled });
    }
    separator();
  }

  const link = pageMayGo(params.linkURL) ? params.linkURL : "";
  if (link !== "") {
    item(t("desktopBrowser.inPage.openLink"), { _tag: "open", url: link });
    item(t("desktopBrowser.inPage.openLinkWindow"), { _tag: "openWindow", url: link });
    // In a private window, a new window is private already.
    if (!tab.private) {
      item(t("desktopBrowser.inPage.openLinkPrivate"), { _tag: "openPrivate", url: link });
    }
    separator();
    item(t("desktopBrowser.inPage.saveLinkAs"), { _tag: "saveAs", url: link });
    item(t("desktopBrowser.inPage.copyLink"), { _tag: "copyText", text: link });
    const words = params.linkText.replace(/\s+/g, " ").trim();
    if (words !== "")
      item(t("desktopBrowser.inPage.copyLinkText"), { _tag: "copyText", text: words });
    ask(t("desktopBrowser.inPage.askLink", { name }), {
      _tag: "link",
      url: link,
      text: params.linkText,
    });
    separator();
  }

  const image = params.mediaType === "image" && pageMayGo(params.srcURL) ? params.srcURL : "";
  if (image !== "") {
    item(t("desktopBrowser.inPage.openImage"), { _tag: "open", url: image });
    item(t("desktopBrowser.inPage.saveImageAs"), { _tag: "saveAs", url: image });
    item(t("desktopBrowser.inPage.copyImage"), { _tag: "copyImage" });
    item(t("desktopBrowser.inPage.copyImageAddress"), { _tag: "copyText", text: image });
    item(t("desktopBrowser.inPage.searchImage"), { _tag: "searchImage", url: image });
    ask(t("desktopBrowser.inPage.askImage", { name }), { _tag: "image", url: image });
    separator();
  }

  // As Chromium's for audio and a video: loop and controls, its file, and for a video, the
  // window it can go in.
  const media =
    params.mediaType === "video" || params.mediaType === "audio" ? params.mediaType : null;
  if (media !== null) {
    const flags = params.mediaFlags;
    item(
      t("desktopBrowser.inPage.loop"),
      { _tag: "media", toggle: "loop" },
      flags.canLoop,
      flags.isLooping,
    );
    item(
      t("desktopBrowser.inPage.showControls"),
      { _tag: "media", toggle: "controls" },
      flags.canToggleControls,
      flags.isControlsVisible,
    );
    separator();
    // A stream the page feeds itself (`blob:`, `data:`) has no address to open or save: a
    // file on the web has one.
    const protocol = URL.parse(params.srcURL)?.protocol;
    const file = protocol === "http:" || protocol === "https:" ? params.srcURL : "";
    if (file !== "") {
      const video = media === "video";
      item(t(video ? "desktopBrowser.inPage.openVideo" : "desktopBrowser.inPage.openAudio"), {
        _tag: "open",
        url: file,
      });
      item(
        t(video ? "desktopBrowser.inPage.saveVideoAs" : "desktopBrowser.inPage.saveAudioAs"),
        { _tag: "saveAs", url: file },
        flags.canSave,
      );
      item(
        t(
          video
            ? "desktopBrowser.inPage.copyVideoAddress"
            : "desktopBrowser.inPage.copyAudioAddress",
        ),
        { _tag: "copyText", text: file },
      );
      separator();
    }
    if (media === "video") {
      item(
        t("desktopBrowser.inPage.pictureInPicture"),
        { _tag: "pictureInPicture" },
        flags.canShowPictureInPicture,
        flags.isShowingPictureInPicture,
      );
      separator();
    }
  }

  const selection = params.selectionText.trim();
  if (selection !== "") {
    // A field's own Copy is with its other edits, below.
    if (!params.isEditable) {
      item(t("desktopBrowser.inPage.copy"), { _tag: "edit", edit: "copy" });
      // The address names the page alone, not a frame inside it.
      if (tab.topFrame && pageMayGo(params.pageURL)) {
        item(t("desktopBrowser.inPage.copyHighlight"), { _tag: "copyHighlight" });
      }
    }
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
    separator();
    // A field that checks no spelling (`spellcheck="false"`) has no spelling rows, as in Chrome.
    if (params.spellcheckEnabled) spellingRows(system, tab, t, submenu);
    if (system.writingDirection !== null) {
      const now = system.writingDirection;
      const direction = (label: string, to: WritingDirection) =>
        leaf(label, { _tag: "writingDirection", direction: to }, true, now === to);
      submenu(t("desktopBrowser.inPage.writingDirection"), [
        direction(t("desktopBrowser.inPage.writingDirection.default"), "default"),
        direction(t("desktopBrowser.inPage.writingDirection.ltr"), "ltr"),
        direction(t("desktopBrowser.inPage.writingDirection.rtl"), "rtl"),
      ]);
    }
    if (emoji && system.platform === "darwin") {
      item(t("desktopBrowser.inPage.emojiAndSymbols"), { _tag: "emoji" });
    }
  }

  if (link === "" && image === "" && media === null && selection === "" && !params.isEditable) {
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

/**
 * A field's spelling rows, as Chrome's: on a Mac, whether spelling is
 * checked as the person types; elsewhere, the languages it is checked in,
 * and the settings that choose them. A private window changes no setting.
 */
const spellingRows = (
  system: PageMenuSystem,
  tab: PageMenuTab,
  t: I18n["t"],
  submenu: (label: string, rows: ReadonlyArray<PageMenuLeaf>) => void,
) => {
  if (tab.private) return;
  const { languages } = system.spelling;
  if (system.platform === "darwin") {
    submenu(t("desktopBrowser.inPage.spellingAndGrammar"), [
      {
        _tag: "item",
        label: t("desktopBrowser.inPage.checkWhileTyping"),
        action: { _tag: "spellCheck", on: languages.length === 0 },
        enabled: true,
        checked: languages.length > 0,
      },
    ]);
    return;
  }
  submenu(t("desktopBrowser.inPage.spellCheck"), [
    ...LANGUAGES.map((language): PageMenuLeaf => ({
      _tag: "item",
      label: LANGUAGE_NAMES[language],
      action: { _tag: "spellLanguage", language, on: !languages.includes(language) },
      enabled: true,
      checked: languages.includes(language),
    })),
    { _tag: "separator" },
    {
      _tag: "item",
      label: t("desktopBrowser.inPage.languageSettings"),
      action: { _tag: "spellSettings" },
      enabled: true,
    },
  ]);
};
