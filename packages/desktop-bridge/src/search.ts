// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Schema from "effect/Schema";

// The search engines the desktop browser's address bar searches with, as
// Chrome keeps them: the ones that come with it and those the person adds,
// each with a shortcut ("keyword") that, typed in the address bar, searches
// with it ("site search"); one is the default, which words typed there go to.

/** An engine: one that comes with the browser by its name, or one the person added by a number. */
export const SearchEngineId = Schema.String.check(
  Schema.isPattern(/^(?:[a-z]{1,32}|custom-[1-9]\d{0,9})$/),
).pipe(Schema.brand("SearchEngineId"));
export type SearchEngineId = typeof SearchEngineId.Type;

/** The engine a browser that has not been told another uses. */
export const DEFAULT_SEARCH_ENGINE = SearchEngineId.make("google");

/** Where `%s` stands for the words searched. */
export const SEARCH_TERMS = "%s";

export const MAX_ENGINE_NAME_LENGTH = 64;
export const MAX_ENGINE_KEYWORD_LENGTH = 64;
export const MAX_ENGINE_URL_LENGTH = 2048;

const Name = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_ENGINE_NAME_LENGTH));
const Keyword = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(MAX_ENGINE_KEYWORD_LENGTH),
  Schema.isPattern(/^\S+$/),
);
const Template = Schema.String.check(Schema.isMaxLength(MAX_ENGINE_URL_LENGTH));

/** An engine the person added: what Chrome's "Site search" lists, with its shortcut. */
export const CustomSearchEngine = Schema.Struct({
  id: SearchEngineId,
  name: Name,
  keyword: Keyword,
  /** The search's address, `%s` where the words go. */
  url: Template,
});
export type CustomSearchEngine = typeof CustomSearchEngine.Type;

/** An engine as the address bar and its settings show it; `custom` when the person added it. */
export const SearchEngine = Schema.Struct({
  ...CustomSearchEngine.fields,
  custom: Schema.Boolean,
});
export type SearchEngine = typeof SearchEngine.Type;

/**
 * How the address bar searches: every engine, those that come with the
 * browser first, and the one words typed there go to. `suggest`: whether
 * what is typed there goes to the engine for the searches it suggests,
 * Chrome's "Autocomplete searches and URLs". `fullUrls`: whether the bar
 * shows the whole address while no one types, Chrome's "Always show full URLs".
 */
export const BrowserAddressBar = Schema.Struct({
  engines: Schema.Array(SearchEngine),
  engine: SearchEngineId,
  suggest: Schema.Boolean,
  fullUrls: Schema.Boolean,
});
export type BrowserAddressBar = typeof BrowserAddressBar.Type;

/** An engine as the person writes it in, to add (`id` null) or to change one they added. */
export const SearchEngineDraft = Schema.Struct({
  id: Schema.NullOr(SearchEngineId),
  name: Schema.String.check(Schema.isMaxLength(MAX_ENGINE_NAME_LENGTH)),
  keyword: Schema.String.check(Schema.isMaxLength(MAX_ENGINE_KEYWORD_LENGTH)),
  url: Template,
});
export type SearchEngineDraft = typeof SearchEngineDraft.Type;

/**
 * The address that searches for `terms` at `template`: each `%s` the words,
 * written as a form writes them (a space as `+`) in the query, as Chrome
 * writes them there, and escaped as a path elsewhere.
 */
export const searchUrl = (template: string, terms: string): string => {
  const query = template.indexOf("?");
  let url = "";
  let from = 0;
  for (let at = template.indexOf(SEARCH_TERMS); at !== -1;) {
    const escaped = encodeURIComponent(terms);
    url += template.slice(from, at);
    url += query !== -1 && at > query ? escaped.replaceAll("%20", "+") : escaped;
    from = at + SEARCH_TERMS.length;
    at = template.indexOf(SEARCH_TERMS, from);
  }
  return url + template.slice(from);
};

/** The address an engine's shortcut alone goes to, as Chrome's does: the site the engine is on. */
export const engineHome = (template: string): string | null => {
  const origin = URL.parse(searchUrl(template, ""))?.origin;
  return origin === undefined || origin === "null" ? null : `${origin}/`;
};

/** A shortcut as typed is matched against an engine's: in any case, without a scheme or `www.`. */
const keywordForm = (keyword: string) =>
  keyword
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/\/$/, "");

/** The engine whose shortcut is `word`, if any. */
export const engineFor = (
  engines: ReadonlyArray<SearchEngine>,
  word: string,
): SearchEngine | undefined => {
  const typed = keywordForm(word);
  return typed === "" ? undefined : engines.find((engine) => keywordForm(engine.keyword) === typed);
};

/**
 * The engine `text` starts with the shortcut of, and the words after it:
 * `query` null when the shortcut stands alone, as typed before Tab or a
 * space takes the person to searching with it.
 */
export const keywordIn = (
  engines: ReadonlyArray<SearchEngine>,
  text: string,
): { readonly engine: SearchEngine; readonly query: string | null } | null => {
  const match = /^(\S+)(?:\s+([\s\S]*))?$/.exec(text.trimStart());
  if (match === null) return null;
  const engine = engineFor(engines, match[1] ?? "");
  if (engine === undefined) return null;
  const rest = match[2];
  return { engine, query: rest === undefined ? null : rest };
};

/** What is wrong with an engine the person wrote in, the first thing, or null when nothing is. */
export type SearchEngineProblem = "name" | "keyword" | "keywordTaken" | "url";

export const searchEngineProblem = (
  draft: SearchEngineDraft,
  engines: ReadonlyArray<SearchEngine>,
): SearchEngineProblem | null => {
  if (draft.name.trim() === "") return "name";
  const keyword = draft.keyword.trim();
  if (keyword === "" || /\s/.test(keyword)) return "keyword";
  const taken = engineFor(engines, keyword);
  if (taken !== undefined && taken.id !== draft.id) return "keywordTaken";
  const url = draft.url.trim();
  if (!url.includes(SEARCH_TERMS)) return "url";
  const protocol = URL.parse(searchUrl(url, "j3"))?.protocol;
  return protocol === "https:" || protocol === "http:" ? null : "url";
};
