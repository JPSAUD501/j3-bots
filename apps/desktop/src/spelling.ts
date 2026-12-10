// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Language } from "@j3-bots/contracts";
import type { Session } from "electron";

// Where the spell checker looks, for the browser's tabs (`browser/app.ts`)
// and for the app's own pages (`appFields.ts`).

/** The spell checker's dictionary for each language the app shows. */
const DICTIONARIES: Readonly<Record<Language, string>> = { en: "en-US", "pt-BR": "pt-BR" };

/**
 * Checks spelling in `session`'s fields in `languages`, or in none with no
 * language. Chromium fetches a language's dictionary the first time it needs
 * it.
 */
export const checkSpelling = (session: Session, languages: ReadonlyArray<Language>) => {
  const available = new Set(session.availableSpellCheckerLanguages);
  const dictionaries = languages
    .map((language) => DICTIONARIES[language])
    .filter((dictionary) => available.has(dictionary));
  session.setSpellCheckerEnabled(dictionaries.length > 0);
  // A Mac's own spell checker finds the language by itself (Electron's API is a no-op there).
  if (dictionaries.length > 0 && process.platform !== "darwin") {
    session.setSpellCheckerLanguages(dictionaries);
  }
};
