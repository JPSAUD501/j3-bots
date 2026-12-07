// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type BrowserAddressBar,
  type CustomSearchEngine,
  DEFAULT_SEARCH_ENGINE,
  type SearchEngine,
  type SearchEngineDraft,
  SearchEngineId,
  searchEngineProblem,
} from "@j3-bots/desktop-bridge";

// The engines the address bar searches with: those that come with the
// browser, each with the shortcut Chrome gives it (its site) and the address
// it suggests searches at, and those the person adds; and the one words
// typed there go to.

/** An engine that comes with the browser, and where it suggests searches, `%s` for what is typed. */
const builtIn = (
  id: string,
  name: string,
  keyword: string,
  url: string,
  suggest: string,
): { readonly engine: SearchEngine; readonly suggest: string } => ({
  engine: { id: SearchEngineId.make(id), name, keyword, url, custom: false },
  suggest,
});

const GOOGLE = builtIn(
  "google",
  "Google",
  "google.com",
  "https://www.google.com/search?q=%s",
  "https://www.google.com/complete/search?client=chrome&ie=UTF-8&oe=UTF-8&q=%s",
);

/**
 * The engines that come with the browser, in the order the settings list
 * them. Each suggests searches in the OpenSearch form, at the address Chrome
 * asks it, without what only Chrome sends (Read, `prepopulated_engines.json`
 * of Chromium's `search_engines_data` at 54e52a25); each answered so on
 * 2026-12-07 (Verified).
 */
const ENGINES = [
  GOOGLE,
  builtIn(
    "bing",
    "Bing",
    "bing.com",
    "https://www.bing.com/search?q=%s",
    "https://www.bing.com/osjson.aspx?query=%s",
  ),
  builtIn(
    "duckduckgo",
    "DuckDuckGo",
    "duckduckgo.com",
    "https://duckduckgo.com/?q=%s",
    "https://duckduckgo.com/ac/?q=%s&type=list",
  ),
  builtIn(
    "brave",
    "Brave",
    "search.brave.com",
    "https://search.brave.com/search?q=%s",
    "https://search.brave.com/api/suggest?q=%s",
  ),
  builtIn(
    "ecosia",
    "Ecosia",
    "ecosia.org",
    "https://www.ecosia.org/search?q=%s",
    "https://ac.ecosia.org?q=%s&type=list",
  ),
  builtIn(
    "yahoo",
    "Yahoo",
    "yahoo.com",
    "https://search.yahoo.com/search?p=%s",
    "https://search.yahoo.com/sugg/chrome?output=fxjson&appid=crmas_sfp&command=%s",
  ),
  builtIn(
    "startpage",
    "Startpage",
    "startpage.com",
    "https://www.startpage.com/sp/search?query=%s",
    "https://www.startpage.com/osuggestions?q=%s",
  ),
];

const BUILT_IN_ENGINES: ReadonlyArray<SearchEngine> = ENGINES.map(({ engine }) => engine);

const SUGGEST = new Map<SearchEngineId, string>(
  ENGINES.map(({ engine, suggest }) => [engine.id, suggest]),
);

/** Where `engine` suggests searches, `%s` for what is typed: none for an engine the person added. */
export const suggestUrlOf = (engine: SearchEngine): string | null =>
  engine.custom ? null : (SUGGEST.get(engine.id) ?? null);

/** The address bar's settings as the app's settings keep them. */
export interface AddressBarSettings {
  readonly engine: SearchEngineId;
  readonly custom: ReadonlyArray<CustomSearchEngine>;
  /** Whether what is typed goes to the engine for its suggestions. */
  readonly suggest: boolean;
  /** Whether the bar shows the whole address while no one types. */
  readonly fullUrls: boolean;
}

/** Every engine: those that come with the browser, then the person's. */
const enginesOf = (custom: ReadonlyArray<CustomSearchEngine>): ReadonlyArray<SearchEngine> => [
  ...BUILT_IN_ENGINES,
  ...custom.map((engine) => ({ ...engine, custom: true })),
];

/** How the address bar searches, as the pages read it: the default an engine that is there. */
export const addressBarOf = (settings: AddressBarSettings): BrowserAddressBar => {
  const engines = enginesOf(settings.custom);
  return {
    engines,
    engine: engines.some((engine) => engine.id === settings.engine)
      ? settings.engine
      : DEFAULT_SEARCH_ENGINE,
    suggest: settings.suggest,
    fullUrls: settings.fullUrls,
  };
};

/** The engine words typed in the address bar go to. */
export const defaultEngine = (addressBar: BrowserAddressBar): SearchEngine =>
  addressBar.engines.find((engine) => engine.id === addressBar.engine) ?? GOOGLE.engine;

/** `settings` with `engine` the default, when it is one of the engines. */
export const withDefaultEngine = (settings: AddressBarSettings, engine: SearchEngineId) =>
  enginesOf(settings.custom).some((each) => each.id === engine)
    ? { ...settings, engine }
    : settings;

/**
 * `settings` with the engine `draft` describes added, numbered after the
 * person's highest, or the one it names changed;
 * unchanged for one that is wrong (`searchEngineProblem`) or names an engine
 * that comes with the browser.
 */
export const withEngine = (
  settings: AddressBarSettings,
  draft: SearchEngineDraft,
): AddressBarSettings => {
  if (searchEngineProblem(draft, enginesOf(settings.custom)) !== null) return settings;
  const written = { name: draft.name.trim(), keyword: draft.keyword.trim(), url: draft.url.trim() };
  if (draft.id !== null) {
    const id = draft.id;
    if (!settings.custom.some((engine) => engine.id === id)) return settings;
    return {
      ...settings,
      custom: settings.custom.map((engine) => (engine.id === id ? { id, ...written } : engine)),
    };
  }
  const numbers = settings.custom.map((engine) => Number(engine.id.slice("custom-".length)));
  const id = SearchEngineId.make(`custom-${Math.max(0, ...numbers) + 1}`);
  return { ...settings, custom: [...settings.custom, { id, ...written }] };
};

/** `settings` without the engine the person added as `engine`, unless it is the default. */
export const withoutEngine = (
  settings: AddressBarSettings,
  engine: SearchEngineId,
): AddressBarSettings =>
  engine === settings.engine
    ? settings
    : { ...settings, custom: settings.custom.filter((each) => each.id !== engine) };
