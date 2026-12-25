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
  /**
   * Words a query is read without: those that only join the others, as "the"
   * and "of", and what anything here is, as "settings".
   */
  readonly joining: string;
  /**
   * What people ask to do with a setting, and what they call any of them:
   * "change", "add", "app". Beside a word that tells which one, they only
   * choose among what that word finds.
   */
  readonly asking: string;
}

/** What the search can find: a setting, or a page of Settings itself. */
export interface SettingsEntry<Id extends string> {
  readonly place: SettingsPlace;
  /** Null for the page or sub-page itself. */
  readonly setting: Id | null;
  readonly title: string;
  /** Where it is, in words; null for a page, which is in the list. */
  readonly within: string | null;
  /** What each word of a query is looked for in. */
  readonly words: Readonly<
    Record<"title" | "terms" | "within" | "hint" | "around", ReadonlyArray<string>>
  >;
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

  const add = (place: SettingsPlace, within: string | null, around: ReadonlyArray<string>) => {
    const named = place.sub !== null && isNamedSubPage(place.sub) ? place.sub._tag : null;
    const { title, description } =
      named === null ? settingsPageWords(place.page, i18n) : settingsSubPageWords(named, i18n);
    const settings = all.filter(
      ([, at]) => at.page === place.page && at.sub?._tag === place.sub?._tag,
    );
    const itself = settings.filter(([id]) => t(definitions[id].label) === title);
    const called = wordsOf(
      [
        named === null ? terms.pages[place.page] : terms.subPages[named],
        ...itself.map(([id]) => terms.settings[id]),
      ].join(" "),
    );
    entries.push({
      place,
      setting: null,
      title,
      within,
      words: {
        title: wordsOf(title),
        terms: called,
        within: wordsOf(within ?? ""),
        hint: wordsOf(description),
        around,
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
          around: [...around, ...called],
        },
      });
    }
    return { title, called };
  };

  for (const page of settingsGroups.flat()) {
    const places = all.map(([, place]) => place).filter((place) => place.page === page);
    if (places.length === 0) continue;
    const { title, called } = add({ page, sub: null }, null, []);
    const subPages = new Map(
      places.flatMap((place) => (place.sub === null ? [] : [[place.sub._tag, place] as const])),
    );
    for (const place of subPages.values()) add(place, title, called);
  }
  return entries;
};

/** The shortest word that may be written wrong and still be found: a letter amiss in a shorter one makes another word. */
const MIN_MISTYPED = 5;

/**
 * Whether `word` begins with `typed` but for one letter added, missing or
 * swapped with the next, or, in a longer word, another in its place. People
 * get the first letter right, and another there makes another word.
 */
const nearlyBegins = (word: string, typed: string): boolean => {
  if (typed.length < MIN_MISTYPED || word[0] !== typed[0]) return false;
  let at = 1;
  while (at < typed.length && word[at] === typed[at]) at += 1;
  const rest = typed.slice(at);
  const left = word.slice(at);
  return (
    left.startsWith(rest.slice(1)) ||
    left.slice(1).startsWith(rest) ||
    (typed.length > MIN_MISTYPED && left.slice(1).startsWith(rest.slice(1))) ||
    (rest.length > 1 && left.startsWith(`${rest[1]}${rest[0]}${rest.slice(2)}`))
  );
};

/** Whether each word typed begins one of `words`: how a long list of choices is searched too. */
export const beginEach = (words: ReadonlyArray<string>, typed: ReadonlyArray<string>): boolean =>
  typed.every((each) => words.some((word) => word.startsWith(each)));

/** How words end for one and for more, and in Portuguese for "o" and "a": "som" and "sons", "escuro" and "escura". */
const endings = [
  ["", "s"],
  ["", "es"],
  ["ao", "oes"],
  ["m", "ns"],
  ["l", "is"],
  ["o", "a"],
  ["os", "as"],
  ["o", "as"],
  ["a", "os"],
] as const;

/** Whether two words are one, but for such an ending. */
const isSameWord = (one: string, other: string): boolean =>
  one === other ||
  (one[0] === other[0] &&
    endings.some(([a, b]) => {
      const turns = (from: string, to: string) =>
        from.endsWith(a) && to === from.slice(0, from.length - a.length) + b;
      return turns(one, other) || turns(other, one);
    }));

/** How an entry holds a word, the most telling first. */
const HELD = {
  /** The word itself, in its name or in what people call it. */
  whole: 0,
  /** The beginning of a word there. */
  begun: 1,
  /** In the name of the place it is on. */
  within: 2,
  /** In the line that says what it does. */
  hint: 3,
  /** In what people call that place: it says where, and only beside a word of the entry's own. */
  around: 4,
  /** In its name or in what people call it, but for a letter wrong. */
  mistyped: 5,
} as const;

type Held = (typeof HELD)[keyof typeof HELD];

/** How `entry` holds a word as it was typed; null when it does not. */
const heldAsTyped = ({ words }: SettingsEntry<string>, typed: string): Held | null => {
  const begins = (word: string) => word.startsWith(typed);
  const own = [...words.title, ...words.terms];
  if (own.some((word) => isSameWord(word, typed))) return HELD.whole;
  if (own.some(begins)) return HELD.begun;
  if (words.within.some(begins)) return HELD.within;
  if (words.hint.some(begins)) return HELD.hint;
  return words.around.some((word) => isSameWord(word, typed)) ? HELD.around : null;
};

/** The same by what an entry is called: not by what it says of itself, nor by a few letters that begin a word. */
const heldByName: typeof heldAsTyped = (entry, typed) => {
  const held = heldAsTyped(entry, typed);
  if (held === HELD.hint) return null;
  const begins = held === HELD.begun || held === HELD.within;
  return begins && typed.length < MIN_MISTYPED ? null : held;
};

/** The same with a mistake in a longer word. */
const heldMistyped: typeof heldAsTyped = (entry, typed) =>
  heldByName(entry, typed) ??
  ([...entry.words.title, ...entry.words.terms].some((word) => nearlyBegins(word, typed))
    ? HELD.mistyped
    : null);

type SearchTerms = Pick<SettingsTerms, "joining" | "asking">;

/** What was typed, without the words that only join the others. */
interface Query {
  /** The words that tell what it is about. */
  readonly telling: ReadonlyArray<string>;
  /** What it asks to do with that. */
  readonly asking: ReadonlyArray<string>;
  /** All of it, and what tells of it: an entry named one of these is what was typed. */
  readonly names: ReadonlyArray<string>;
  readonly joining: ReadonlySet<string>;
}

const queryOf = (words: ReadonlyArray<string>, terms: SearchTerms): Query => {
  const joining = new Set(wordsOf(terms.joining));
  const asks = new Set(wordsOf(terms.asking));
  const said = words.filter((word) => !joining.has(word));
  const told = said.filter((word) => !asks.has(word));
  // "Update the app" has no other word to tell what it is about, and "the" none but itself.
  const telling = told.length > 0 ? told : said.length > 0 ? said : words;
  return {
    telling,
    asking: said.filter((word) => !telling.includes(word)),
    names: [words.join(" "), telling.join(" ")],
    joining,
  };
};

/** How many of `words` are in none of `others`. */
const missing = (words: ReadonlyArray<string>, others: ReadonlyArray<string>): number =>
  words.filter((word) => !others.some((other) => isSameWord(word, other))).length;

/** Whether `name` is one of `names`: 0 as it is, 1 but for an ending, 2 when it is not. */
const farFromNames = (names: ReadonlyArray<string>, name: string): number => {
  if (names.includes(name)) return 0;
  return names.some((typed) => isSameWord(typed, name)) ? 1 : 2;
};

/** How an entry answers a query. */
interface Answer<Id extends string> {
  readonly entry: SettingsEntry<Id>;
  /** How many telling words it holds. */
  readonly holds: number;
  /** The lowest the best, the first number that differs deciding. */
  readonly order: ReadonlyArray<number>;
}

const answerOf = <Id extends string>(
  entry: SettingsEntry<Id>,
  { telling, asking, names, joining }: Query,
  heldBy: typeof heldAsTyped,
): Answer<Id> | null => {
  const held = telling.flatMap((word) => heldBy(entry, word) ?? []);
  // It holds none of them, or only its place does.
  if (held.every((at) => at === HELD.around)) return null;
  const { title, terms } = entry.words;
  const own = [...title, ...terms];
  const name = title.join(" ");
  const nameTells = title.filter((word) => !joining.has(word));
  return {
    entry,
    holds: held.length,
    order: [
      // By the word it holds least.
      Math.max(...held),
      missing(asking, own),
      farFromNames(names, name),
      // A page before what is on it.
      entry.within === null ? 0 : 1,
      // A word as it was typed before one that ends another way: "logs" is not the "log" of "log in".
      telling.filter((word) => !own.includes(word)).length,
      // How far its name is from what was typed.
      missing(telling, title) + missing(nameTells, telling),
    ],
  };
};

const compareAnswers = (a: Answer<string>, b: Answer<string>): number =>
  a.order.map((at, index) => at - (b.order[index] ?? 0)).find((by) => by !== 0) ?? 0;

/**
 * The entries `query` finds, the best first and equals in their own order.
 * Each telling word typed begins a word of the entry, so "ia" does not find
 * "aparência". When nothing holds them all, a longer word may have a mistake.
 * When still nothing does, some word is one nobody listed, as a rare verb:
 * the answers are then what holds the most of them, and at least half.
 */
export const searchSettings = <Id extends string>(
  entries: ReadonlyArray<SettingsEntry<Id>>,
  query: string,
  terms: SearchTerms,
): ReadonlyArray<SettingsEntry<Id>> => {
  const words = wordsOf(query);
  if (words.length === 0) return [];
  const asked = queryOf(words, terms);
  const every = asked.telling.length;
  const answers = (heldBy: typeof heldAsTyped, least: number) => {
    const found = entries.flatMap((entry) => answerOf(entry, asked, heldBy) ?? []);
    const most = Math.max(least, ...found.map(({ holds }) => holds));
    return found
      .filter(({ holds }) => holds >= most)
      .toSorted(compareAnswers)
      .map(({ entry }) => entry);
  };
  const typed = answers(heldAsTyped, every);
  if (typed.length > 0) return typed;
  const mistyped = answers(heldMistyped, every);
  return mistyped.length > 0 ? mistyped : answers(heldByName, every / 2);
};
