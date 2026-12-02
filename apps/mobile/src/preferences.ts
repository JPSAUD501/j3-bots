// SPDX-License-Identifier: AGPL-3.0-or-later
import { type Appearance, type Language, LANGUAGES, ThemeId } from "@j3-bots/contracts";
import { createI18n, type I18n, resolveLocale } from "@j3-bots/i18n";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { getLocales } from "expo-localization";
import { Storage } from "expo-sqlite/kv-store";
import { useSyncExternalStore } from "react";
import { Uniwind } from "uniwind";
import { keepNightMode } from "./platform/nightMode.ts";

// The appearance this phone shows, the theme it picked, its language, and
// whether a conversation shows its browsing bar. The appearance and the theme
// are the person's once they pick them, which the server keeps and every
// device follows (decision 0149, themes/ThemeRuntime.tsx); until then the
// phone's own. The phone keeps the appearance it showed last, so the app
// starts in it before the server answers. The language and the bar are the
// phone's own. The appearance and the language default to following the
// system, and the theme to the server's. They are the phone's, not a
// pairing's: signing out keeps them. They are read synchronously, before the
// first screen, from expo-sqlite's key-value store, which is a database of
// its own.

const AppearanceChoice = Schema.Literals(["system", "light", "dark"]);

const LanguageChoice = Schema.Literals(["system", ...LANGUAGES]);
export type LanguageChoice = typeof LanguageChoice.Type;

const KEYS = {
  appearance: "j3:appearance",
  language: "j3:language",
  theme: "j3:theme",
  browsingBar: "j3:browsing-bar",
} as const;

interface Preferences {
  readonly appearance: Appearance;
  readonly language: LanguageChoice;
  /**
   * The theme this phone picked, shown while the person has picked none the
   * server keeps; null for the server's default.
   */
  readonly themeId: ThemeId | null;
  /**
   * A conversation shows its browsing bar while a bot is on a tab: on until
   * the person closes the bar, or turns it off in Settings, which turns it on again.
   */
  readonly browsingBar: boolean;
}

function readRaw(key: string): string | null {
  try {
    return Storage.getItemSync(key);
  } catch {
    // A store that cannot be read leaves the default.
    return null;
  }
}

function readStored<A extends string>(key: string, schema: Schema.Codec<A>, fallback: A): A {
  return Option.getOrElse(Schema.decodeUnknownOption(schema)(readRaw(key)), () => fallback);
}

/** Keeps `value`, or forgets the key for the default, which is never stored. */
function writeStored(key: string, value: string | null) {
  try {
    if (value === null) Storage.removeItemSync(key);
    else Storage.setItemSync(key, value);
  } catch {
    // The choice still applies until the app restarts; it is just not remembered.
  }
}

let current: Preferences = {
  appearance: readStored(KEYS.appearance, AppearanceChoice, "system"),
  language: readStored(KEYS.language, LanguageChoice, "system"),
  themeId: Option.getOrNull(Schema.decodeUnknownOption(ThemeId)(readRaw(KEYS.theme))),
  browsingBar: readRaw(KEYS.browsingBar) !== "off",
};
const listeners = new Set<() => void>();

const update = (next: Preferences) => {
  current = next;
  for (const listener of listeners) listener();
};

/**
 * Applies `appearance` to everything that draws in a theme: Uniwind's theme,
 * which also sets the color scheme React Native reports, which the navigation
 * and the system bars follow; and the system's own record of it, for the
 * splash screen of the next launch.
 */
const apply = (appearance: Appearance) => {
  Uniwind.setTheme(appearance);
  keepNightMode(appearance);
};

/** Applies the saved appearance; the app calls it once before its first screen. */
export const applyAppearance = (): void => apply(current.appearance);

/**
 * Shows `appearance` on this phone, and keeps it for the next launch. The
 * person picks one with `usePickAppearance`, which comes here.
 */
export function showAppearance(appearance: Appearance): void {
  if (appearance === current.appearance) return;
  writeStored(KEYS.appearance, appearance === "system" ? null : appearance);
  apply(appearance);
  update({ ...current, appearance });
}

/**
 * Keeps `themeId` as this phone's pick, shown while the server keeps no theme
 * of the person's. The person picks one with `usePickTheme`, which comes here.
 */
export function keepThemeId(themeId: ThemeId): void {
  writeStored(KEYS.theme, themeId);
  update({ ...current, themeId });
}

/**
 * Forgets this phone's own pick once the server keeps the person's theme,
 * which every device shows from then on, so nothing reads it again.
 */
export function forgetThemeId(): void {
  if (current.themeId === null) return;
  writeStored(KEYS.theme, null);
  update({ ...current, themeId: null });
}

export function setLanguage(language: LanguageChoice): void {
  writeStored(KEYS.language, language === "system" ? null : language);
  update({ ...current, language });
}

/** Shows the browsing bar in every conversation, or no longer in any. */
export function setBrowsingBarShown(shown: boolean): void {
  writeStored(KEYS.browsingBar, shown ? null : "off");
  update({ ...current, browsingBar: shown });
}

/** Calls `listener` after each change of a preference. Returns the function that stops it. */
export const subscribePreferences = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const usePreferences = (): Preferences =>
  useSyncExternalStore(subscribePreferences, () => current);

/** The language chosen, or the first of the device's languages J3 Bots has: the one the app shows. */
export const shownLanguage = (choice: LanguageChoice = current.language): Language =>
  choice === "system" ? resolveLocale(getLocales().map((locale) => locale.languageTag)) : choice;

/** The catalog in the language chosen, or in the first of the device's languages J3 Bots has. */
export const i18nFor = (language: LanguageChoice): I18n => createI18n(shownLanguage(language));
