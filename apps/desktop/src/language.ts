// SPDX-License-Identifier: AGPL-3.0-or-later
import { IPC_CHANNELS, LanguageReport } from "@j3-bots/desktop-bridge";
import { createI18n, type I18n, resolveLocale } from "@j3-bots/i18n";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { app, ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from "electron";

// The language the app's own words take outside its pages, in its menus and
// the tray: the page's once it reports it, and the system's until then.

const decodeLanguage = Schema.decodeUnknownOption(LanguageReport);

export interface Language {
  /** The app's words, in the language now. */
  readonly i18n: () => I18n;
  /** Calls `listener` each time the language changes, for as long as the scope lasts. */
  readonly onChange: (listener: () => void) => void;
}

/** A label as a native menu shows it: on Linux and Windows a lone `&` marks the key that follows. */
export const menuLabel = (label: string) =>
  process.platform === "darwin" ? label : label.replaceAll("&", "&&");

/** Follows the language the page reports for as long as the scope lasts. */
export const serve = Effect.fn("desktop.language")(function* (
  fromApp: (event: IpcMainEvent | IpcMainInvokeEvent) => boolean,
) {
  let i18n: I18n = createI18n(resolveLocale(app.getPreferredSystemLanguages()));
  const listeners = new Set<() => void>();
  yield* Effect.acquireRelease(
    Effect.sync(() =>
      ipcMain.on(IPC_CHANNELS.language, (event, report: unknown) => {
        const decoded = decodeLanguage(report);
        if (!fromApp(event) || Option.isNone(decoded)) return;
        if (decoded.value.language === i18n.locale) return;
        i18n = createI18n(decoded.value.language);
        for (const listener of listeners) listener();
      }),
    ),
    () =>
      Effect.sync(() => {
        ipcMain.removeAllListeners(IPC_CHANNELS.language);
        listeners.clear();
      }),
  );
  const language: Language = {
    i18n: () => i18n,
    onChange: (listener) => {
      listeners.add(listener);
    },
  };
  return language;
});
