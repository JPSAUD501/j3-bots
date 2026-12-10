// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import {
  app,
  BrowserWindow,
  clipboard,
  type ContextMenuParams,
  Menu,
  type MenuItemConstructorOptions,
  session,
  type WebContents,
  webContents,
} from "electron";
import { appMenu, type EditAction } from "./editMenu.ts";
import { type Language, menuLabel } from "./language.ts";
import { isAppUrl } from "./navigation.ts";
import { checkSpelling } from "./spelling.ts";

// The fields of the app's own pages, in every window it draws itself (the
// main window, an app's window, quick access, the browser's own toolbar):
// spelling is checked in the language the app shows, and a right-click
// opens the system's menu with a misspelled word's corrections and the
// field's edits, as Chrome's does. The browser's tabs show the web and have
// a menu of their own (`browser/contextMenu.ts`).

/** Does a field's edit or correction in `contents`, or copies text, as a menu's row asks. */
export const performEdit = (contents: WebContents, action: EditAction) => {
  switch (action._tag) {
    case "edit":
      switch (action.edit) {
        case "undo":
          return contents.undo();
        case "redo":
          return contents.redo();
        case "cut":
          return contents.cut();
        case "copy":
          return contents.copy();
        case "paste":
          return contents.paste();
        case "pasteAsText":
          return contents.pasteAndMatchStyle();
        case "selectAll":
          return contents.selectAll();
      }
      return;
    case "replaceMisspelling":
      return contents.replaceMisspelling(action.word);
    case "learnWord":
      contents.session.addWordToSpellCheckerDictionary(action.word);
      return;
    case "copyText":
      return clipboard.writeText(action.text);
  }
};

/** Checks the spelling of the app's own pages, and gives them their menu, for as long as the scope lasts. */
export const serve = Effect.fn("desktop.appFields")(function* (options: {
  readonly appOrigin: string;
  readonly language: Language;
}) {
  const { appOrigin, language } = options;
  // Every window of the app's own shares the default session; the browser's tabs have theirs.
  const own = session.defaultSession;
  const spell = () => checkSpelling(own, [language.i18n().locale]);
  spell();
  language.onChange(spell);

  /** The menu for the person's right-click at `params` in `contents`, if it has a row. */
  const openMenu = (contents: WebContents, params: ContextMenuParams) => {
    if (contents.isDestroyed() || !isAppUrl(contents.getURL(), appOrigin)) return;
    const rows = appMenu(params, language.i18n());
    if (rows.length === 0) return;
    const template = rows.map((row): MenuItemConstructorOptions => {
      switch (row._tag) {
        case "separator":
          return { type: "separator" };
        case "note":
          return { label: menuLabel(row.label), enabled: false };
        case "item":
          return {
            label: menuLabel(row.label),
            enabled: row.enabled,
            click: () => {
              if (!contents.isDestroyed()) performEdit(contents, row.action);
            },
          };
      }
    });
    const window = BrowserWindow.fromWebContents(contents);
    Menu.buildFromTemplate(template).popup(window === null ? {} : { window });
  };

  const follow = (contents: WebContents) => {
    if (contents.session !== own) return;
    contents.on("context-menu", (_event, params) => openMenu(contents, params));
  };
  const created = (_event: unknown, contents: WebContents) => follow(contents);
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      for (const contents of webContents.getAllWebContents()) follow(contents);
      app.on("web-contents-created", created);
    }),
    () => Effect.sync(() => app.off("web-contents-created", created)),
  );
});
