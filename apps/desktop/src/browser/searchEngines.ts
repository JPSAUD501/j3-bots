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
// browser, each with the shortcut Chrome gives it (its site), and those the
// person adds; and the one words typed there go to.

/** An engine that comes with the browser. */
const builtIn = (id: string, name: string, keyword: string, url: string): SearchEngine => ({
  id: SearchEngineId.make(id),
  name,
  keyword,
  url,
  custom: false,
});

const GOOGLE = builtIn("google", "Google", "google.com", "https://www.google.com/search?q=%s");

/** The engines that come with the browser, in the order the settings list them. */
const BUILT_IN_ENGINES: ReadonlyArray<SearchEngine> = [
  GOOGLE,
  builtIn("bing", "Bing", "bing.com", "https://www.bing.com/search?q=%s"),
  builtIn("duckduckgo", "DuckDuckGo", "duckduckgo.com", "https://duckduckgo.com/?q=%s"),
  builtIn("brave", "Brave", "search.brave.com", "https://search.brave.com/search?q=%s"),
  builtIn("ecosia", "Ecosia", "ecosia.org", "https://www.ecosia.org/search?q=%s"),
  builtIn("yahoo", "Yahoo", "yahoo.com", "https://search.yahoo.com/search?p=%s"),
  builtIn(
    "startpage",
    "Startpage",
    "startpage.com",
    "https://www.startpage.com/sp/search?query=%s",
  ),
];

/** The search settings as the app's settings keep them. */
export interface SearchSettings {
  readonly engine: SearchEngineId;
  readonly custom: ReadonlyArray<CustomSearchEngine>;
}

/** Every engine: those that come with the browser, then the person's. */
const enginesOf = (custom: ReadonlyArray<CustomSearchEngine>): ReadonlyArray<SearchEngine> => [
  ...BUILT_IN_ENGINES,
  ...custom.map((engine) => ({ ...engine, custom: true })),
];

/** How the address bar searches, as the pages read it: the default an engine that is there. */
export const addressBarOf = (settings: SearchSettings): BrowserAddressBar => {
  const engines = enginesOf(settings.custom);
  return {
    engines,
    engine: engines.some((engine) => engine.id === settings.engine)
      ? settings.engine
      : DEFAULT_SEARCH_ENGINE,
  };
};

/** The engine words typed in the address bar go to. */
export const defaultEngine = (addressBar: BrowserAddressBar): SearchEngine =>
  addressBar.engines.find((engine) => engine.id === addressBar.engine) ?? GOOGLE;

/** `settings` with `engine` the default, when it is one of the engines. */
export const withDefaultEngine = (settings: SearchSettings, engine: SearchEngineId) =>
  enginesOf(settings.custom).some((each) => each.id === engine)
    ? { ...settings, engine }
    : settings;

/**
 * `settings` with the engine `draft` describes added, numbered after the
 * person's highest, or the one it names changed;
 * unchanged for one that is wrong (`searchEngineProblem`) or names an engine
 * that comes with the browser.
 */
export const withEngine = (settings: SearchSettings, draft: SearchEngineDraft): SearchSettings => {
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
export const withoutEngine = (settings: SearchSettings, engine: SearchEngineId): SearchSettings =>
  engine === settings.engine
    ? settings
    : { ...settings, custom: settings.custom.filter((each) => each.id !== engine) };
