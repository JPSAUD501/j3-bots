// SPDX-License-Identifier: AGPL-3.0-or-later
import type { I18n, KeyWith } from "@j3-bots/i18n";
import type { AndroidSettingId } from "./android.ts";
import type { OfferedSettings } from "./define.ts";
import {
  isNamedSubPage,
  type NamedSubPage,
  type SettingsPage,
  type SettingsPlace,
  settingsGroups,
  settingsPageWords,
  settingsSubPageWords,
} from "./places.ts";
import type { WebSettingId } from "./web.ts";

/**
 * What a person may type for a setting or a page that its own words do not
 * say, in one language: everyday names, what another app calls it, and what
 * it was called here before.
 */
export interface SettingsTerms {
  readonly pages: Readonly<Record<SettingsPage, string>>;
  readonly subPages: Readonly<Record<NamedSubPage, string>>;
  readonly settings: Readonly<Record<WebSettingId | AndroidSettingId, string>>;
  /** Words that join others and find nothing themselves, as "the" and "of". */
  readonly joining: string;
}

/** What the search can find: a setting, or a page of Settings itself. */
export interface SettingsEntry<Id extends string> {
  readonly place: SettingsPlace;
  /** Null for the page or sub-page itself. */
  readonly setting: Id | null;
  readonly title: string;
  /** Where it is, in words; null for a page, which is in the list. */
  readonly within: string | null;
  /** What each word of a query is looked for in, the most telling first. */
  readonly words: Readonly<Record<"title" | "terms" | "within" | "hint", ReadonlyArray<string>>>;
}

/** Text as the search compares it: case and accents set aside. */
const fold = (text: string): string => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();

/** The words of `text`, folded. */
export const wordsOf = (text: string): ReadonlyArray<string> =>
  fold(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== "");

/**
 * Everything the search can find now, in the order Settings has it: each page
 * with a setting on offer, its settings, and what opens under it with its
 * own. A setting named as the place it is on, as Usage, is that place.
 */
export const settingsEntries = <Id extends WebSettingId | AndroidSettingId>(
  definitions: Readonly<Record<Id, { readonly label: KeyWith; readonly hint?: KeyWith }>>,
  offered: OfferedSettings<Id>,
  terms: SettingsTerms,
  i18n: I18n,
): ReadonlyArray<SettingsEntry<Id>> => {
  const { t } = i18n;
  const entries: Array<SettingsEntry<Id>> = [];
  const all = [...offered];

  const add = (place: SettingsPlace, within: string | null) => {
    const named = place.sub !== null && isNamedSubPage(place.sub) ? place.sub._tag : null;
    const { title, description } =
      named === null ? settingsPageWords(place.page, i18n) : settingsSubPageWords(named, i18n);
    const settings = all.filter(
      ([, at]) => at.page === place.page && at.sub?._tag === place.sub?._tag,
    );
    const itself = settings.filter(([id]) => t(definitions[id].label) === title);
    entries.push({
      place,
      setting: null,
      title,
      within,
      words: {
        title: wordsOf(title),
        terms: wordsOf(
          [
            named === null ? terms.pages[place.page] : terms.subPages[named],
            ...itself.map(([id]) => terms.settings[id]),
          ].join(" "),
        ),
        within: wordsOf(within ?? ""),
        hint: wordsOf(description),
      },
    });
    const inside =
      within === null ? title : t("settings.search.within", { page: within, sub: title });
    for (const entry of settings) {
      if (itself.includes(entry)) continue;
      const [id, at] = entry;
      const { label, hint } = definitions[id];
      const name = t(label);
      entries.push({
        place: at,
        setting: id,
        title: name,
        within: inside,
        words: {
          title: wordsOf(name),
          terms: wordsOf(terms.settings[id]),
          within: wordsOf(inside),
          hint: wordsOf(hint === undefined ? "" : t(hint)),
        },
      });
    }
    return title;
  };

  for (const page of settingsGroups.flat()) {
    const places = all.map(([, place]) => place).filter((place) => place.page === page);
    if (places.length === 0) continue;
    const title = add({ page, sub: null }, null);
    const subPages = new Map(
      places.flatMap((place) => (place.sub === null ? [] : [[place.sub._tag, place] as const])),
    );
    for (const place of subPages.values()) add(place, title);
  }
  return entries;
};

/** The shortest word that may be written wrong and still be found: a letter changed in a shorter one makes another word. */
const MIN_MISTYPED = 5;

/** Whether `word` begins with `typed` but for one letter added, missing, changed or swapped with the next. */
const nearlyBegins = (word: string, typed: string): boolean => {
  if (typed.length < MIN_MISTYPED) return false;
  let at = 0;
  while (at < typed.length && word[at] === typed[at]) at += 1;
  const rest = typed.slice(at);
  const left = word.slice(at);
  return (
    left.startsWith(rest.slice(1)) ||
    left.slice(1).startsWith(rest) ||
    left.slice(1).startsWith(rest.slice(1)) ||
    (rest.length > 1 && left.startsWith(`${rest[1]}${rest[0]}${rest.slice(2)}`))
  );
};

type Begins = (word: string, typed: string) => boolean;
const begins: Begins = (word, typed) => word.startsWith(typed);

/** Whether each word typed begins one of `words`: how a long list of choices is searched too. */
export const beginEach = (words: ReadonlyArray<string>, typed: ReadonlyArray<string>): boolean =>
  typed.every((each) => words.some((word) => begins(word, each)));

/** How well `entry` answers what was typed, the lowest the best; null when a telling word is found nowhere. */
const rankOf = (
  { words }: SettingsEntry<string>,
  typed: string,
  telling: ReadonlyArray<string>,
  matches: Begins,
): number | null => {
  const title = words.title.join(" ");
  if (title === typed) return 0;
  if (title.startsWith(typed)) return 1;
  const fields = [words.title, words.terms, words.within, words.hint];
  let furthest = 0;
  for (const word of telling) {
    const found = fields.findIndex((field) => field.some((each) => matches(each, word)));
    if (found === -1) return null;
    furthest = Math.max(furthest, found);
  }
  return 2 + furthest;
};

/**
 * The entries `query` finds, the best first and equals in their own order.
 * Each word typed begins a word of the entry, so "ia" does not find
 * "aparência". Only when that finds nothing may a longer word have a mistake.
 */
export const searchSettings = <Id extends string>(
  entries: ReadonlyArray<SettingsEntry<Id>>,
  query: string,
  terms: Pick<SettingsTerms, "joining">,
): ReadonlyArray<SettingsEntry<Id>> => {
  const joining = new Set(wordsOf(terms.joining));
  const every = wordsOf(query);
  if (every.length === 0) return [];
  const told = every.filter((word) => !joining.has(word));
  const telling = told.length === 0 ? every : told;
  const found = (matches: Begins) =>
    entries
      .flatMap((entry) => {
        const rank = rankOf(entry, every.join(" "), telling, matches);
        return rank === null ? [] : [{ entry, rank }];
      })
      .toSorted((a, b) => a.rank - b.rank)
      .map(({ entry }) => entry);
  const exact = found(begins);
  return exact.length > 0
    ? exact
    : found((word, each) => begins(word, each) || nearlyBegins(word, each));
};
