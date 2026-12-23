// SPDX-License-Identifier: AGPL-3.0-or-later
import { type Appearance, LANGUAGES, ThemeId } from "@j3-bots/contracts";
import { colors } from "@j3-bots/design-tokens";
import { PAGES_LOOK_KEYS } from "@j3-bots/desktop-bridge";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useSyncExternalStore } from "react";
import { drawLook, keepLook, lookFrom, storedLook, type ThemeLook } from "../themes/look";

/**
 * The appearance this browser shows, the theme it picked and its language.
 * The appearance and the theme are the person's once they pick them, which
 * the server keeps and every device follows (decision 0149,
 * `themes/ThemeRuntime.tsx`); until then this browser's own. It keeps the
 * appearance it showed last, so index.html paints in it, and in the look of
 * the theme shown last (`themes/look.ts`), before the server answers. The
 * language is this browser's own. The appearance and the language default to
 * following the system, and the theme to the server's.
 */

const AppearanceChoice = Schema.Literals(["system", "light", "dark"]);

const LanguageChoice = Schema.Literals(["system", ...LANGUAGES]);
export type LanguageChoice = typeof LanguageChoice.Type;

const KEYS = {
  appearance: PAGES_LOOK_KEYS.appearance,
  language: PAGES_LOOK_KEYS.language,
  theme: "j3:theme",
} as const;

interface Preferences {
  readonly appearance: Appearance;
  readonly language: LanguageChoice;
  /**
   * The theme this browser picked, shown while the person has picked none the
   * server keeps; null for the server's default.
   */
  readonly themeId: ThemeId | null;
  /** The theme in effect once "system" is resolved. */
  readonly theme: "light" | "dark";
  /** The look of the theme this browser shows, null for the stock one. */
  readonly look: ThemeLook | null;
}

function readRaw(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    // Storage can be unavailable (private windows, blocked site data); the default applies.
    return null;
  }
}

function readStored<A extends string>(key: string, schema: Schema.Codec<A>, fallback: A): A {
  return Option.getOrElse(Schema.decodeUnknownOption(schema)(readRaw(key)), () => fallback);
}

function writeStored(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // The choice still applies to this page; it is just not remembered.
  }
}

const systemDark = window.matchMedia("(prefers-color-scheme: dark)");
const listeners = new Set<() => void>();

let look = storedLook();
/** The appearance this page is given instead of its person's choice, as a Mini App is Telegram's; null for the choice. */
let given: "light" | "dark" | null = null;
/** This page shows the stock look whatever theme its person picked, as a private window does. */
let stock = false;

/** The look this page draws: its person's, unless it shows the stock one. */
const shownLook = () => (stock ? null : look);

function compute(): Preferences {
  const appearance = readStored(KEYS.appearance, AppearanceChoice, "system");
  const language = readStored(KEYS.language, LanguageChoice, "system");
  const themeId = Option.getOrNull(Schema.decodeUnknownOption(ThemeId)(readRaw(KEYS.theme)));
  const theme =
    given ?? (appearance === "system" ? (systemDark.matches ? "dark" : "light") : appearance);
  return { appearance, language, themeId, theme, look: shownLook() };
}

/**
 * The browser's own chrome, such as an installed app's title bar or a phone's
 * address bar, in the theme's canvas. The page carries one `theme-color` for
 * each system appearance; with one chosen, both give its canvas.
 */
function applyThemeColor({ appearance, theme, look }: Preferences) {
  const canvas = {
    light: look?.window.light.background ?? colors.background.light,
    dark: look?.window.dark.background ?? colors.background.dark,
  };
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    const own = meta.media.includes("dark") ? "dark" : "light";
    meta.content = canvas[appearance === "system" ? own : theme];
  }
}

/** Draws `preferences` on this page: the class of its appearance, and the browser's chrome. */
function apply(preferences: Preferences) {
  const root = document.documentElement;
  root.classList.toggle("dark", preferences.theme === "dark");
  root.classList.toggle("light", preferences.theme === "light");
  applyThemeColor(preferences);
}

// The page is drawn from what this reads, not left as index.html painted it:
// another page of this app, as the main window, may have changed the look in
// between, before this listened for it.
let snapshot = compute();
drawLook(shownLook());
apply(snapshot);

function refresh() {
  snapshot = compute();
  apply(snapshot);
  for (const listener of listeners) listener();
}

systemDark.addEventListener("change", refresh);
window.addEventListener("storage", (event) => {
  if (event.key === PAGES_LOOK_KEYS.theme) {
    // Another page of this app, such as the main window, changed the theme.
    look = lookFrom(event.newValue);
    drawLook(shownLook());
    refresh();
  }
  if (event.key === KEYS.appearance || event.key === KEYS.language || event.key === KEYS.theme) {
    refresh();
  }
});

/**
 * Shows `appearance` on this browser, and keeps it for the next page's first
 * paint. The person picks one with `usePickAppearance`, which comes here.
 */
export function showAppearance(appearance: Appearance) {
  writeStored(KEYS.appearance, appearance === "system" ? null : appearance);
  refresh();
}

/**
 * Keeps `themeId` as this browser's pick, shown while the server keeps no
 * theme of the person's. The person picks one with `usePickTheme`, which
 * comes here.
 */
export function keepThemeId(themeId: ThemeId) {
  writeStored(KEYS.theme, themeId);
  refresh();
}

/**
 * Forgets this browser's own pick once the server keeps the person's theme,
 * which every device shows from then on, so nothing reads it again.
 */
export function forgetThemeId() {
  if (readRaw(KEYS.theme) === null) return;
  writeStored(KEYS.theme, null);
  refresh();
}

/** Draws the theme this browser shows, and keeps it for the next page. */
export function showLook(next: ThemeLook | null) {
  if (next?.id === look?.id && next?.colors === look?.colors && next?.css === look?.css) return;
  look = next;
  drawLook(shownLook());
  keepLook(next);
  refresh();
}

/**
 * Shows this page in `appearance` whatever its person chose, as a Mini App
 * follows Telegram's (decision 0136), or in their choice again for null.
 * Nothing is kept: it is this page's alone.
 */
export function giveAppearance(appearance: "light" | "dark" | null) {
  given = appearance;
  refresh();
}

/**
 * Shows this page in the stock theme's dark appearance whatever its person
 * picked, as a private window is drawn (decision 0169), or in their choice
 * again for false. Nothing is kept: it is this page's alone.
 */
export function giveStockDark(on: boolean) {
  if (stock === on) return;
  stock = on;
  given = on ? "dark" : null;
  drawLook(shownLook());
  refresh();
}

export function setLanguage(language: LanguageChoice) {
  writeStored(KEYS.language, language === "system" ? null : language);
  refresh();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function usePreferences(): Preferences {
  return useSyncExternalStore(subscribe, () => snapshot);
}
