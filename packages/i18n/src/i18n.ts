// SPDX-License-Identifier: AGPL-3.0-or-later
import { LANGUAGES, type Language } from "@j3-bots/contracts";
import type { en } from "./en.ts";

/**
 * The translation layer. English is the source: `en.ts` holds every interface
 * sentence, whole, with `{name}` placeholders. Other catalogs must have every
 * key, keep every placeholder and add none, or they do not type-check.
 *
 * Plural sentences are two keys, `….one` and `….other`, chosen with the
 * locale's plural rules. The languages are the contract's `LANGUAGES`, the
 * ones a device registers for its pushes, so a catalog exists for each.
 */

type Source = typeof en;
type MessageKey = keyof Source;

type Placeholders<S extends string> = S extends `${string}{${infer P}}${infer Rest}`
  ? P | Placeholders<Rest>
  : never;

type UnionToIntersection<U> = (U extends unknown ? (u: U) => void : never) extends (
  i: infer I,
) => void
  ? I
  : never;

/** A translated sentence: any text that keeps the source's placeholders. */
type Keeping<P extends string> = [P] extends [never]
  ? string
  : UnionToIntersection<P extends string ? `${string}{${P}}${string}` : never>;

export type Catalog = { readonly [K in MessageKey]: Keeping<Placeholders<Source[K]>> };

/**
 * Some of a language's sentences: a whole catalog, or the part of it a page
 * needs, such as one window of the web client's (apps/web/i18n). Reading a
 * sentence it lacks throws.
 */
export type Messages = { readonly [K in MessageKey]?: string };

/**
 * `C` as it is when no sentence of it has a placeholder the source lacks;
 * otherwise each such sentence's type names what it adds, so `C` is refused.
 */
export type AddingNone<C extends Catalog> = {
  readonly [K in MessageKey]: [Exclude<Placeholders<C[K]>, Placeholders<Source[K]>>] extends [never]
    ? C[K]
    : `adds {${Exclude<Placeholders<C[K]>, Placeholders<Source[K]>>}}`;
};

type Params<K extends MessageKey> = Placeholders<Source[K]>;

/** The keys whose sentences take exactly the placeholders `P`: by default, none. */
export type KeyWith<P extends string = never> = {
  [K in MessageKey]: [Params<K>] extends [P] ? ([P] extends [Params<K>] ? K : never) : never;
}[MessageKey];

type Args<K extends MessageKey> = [Params<K>] extends [never]
  ? []
  : [params: Readonly<Record<Params<K>, string | number>>];

type PluralKey = {
  [K in MessageKey]: K extends `${infer Base}.other` ? Base : never;
}[MessageKey];

type PluralArgs<B extends PluralKey> =
  Exclude<Params<`${B}.other`>, "count"> extends infer P extends string
    ? [P] extends [never]
      ? []
      : [params: Readonly<Record<P, string | number>>]
    : never;

/** Each language named in itself, so it can be found from any other. */
export const LANGUAGE_NAMES: Record<Language, string> = {
  en: "English",
  "pt-BR": "Português (Brasil)",
};

export interface I18n {
  readonly locale: Language;
  /** A sentence from the catalog, with its placeholders filled in. */
  t<K extends MessageKey>(key: K, ...args: Args<K>): string;
  /**
   * A sentence split around its placeholders, whose values stay as given: for
   * a value drawn apart from the words around it, such as a command.
   */
  parts<K extends MessageKey, V extends object>(
    key: K,
    values: Readonly<Record<Params<K>, V>>,
  ): ReadonlyArray<string | V>;
  /** A sentence that depends on a count, which fills `{count}`. */
  plural<B extends PluralKey>(key: B, count: number, ...args: PluralArgs<B>): string;
  /**
   * A plural sentence split around its other placeholders, whose values stay
   * as given: for a value drawn apart from the words around it.
   */
  pluralParts<B extends PluralKey, V extends object>(
    key: B,
    count: number,
    values: Readonly<Record<Exclude<Params<`${B}.other`>, "count">, V>>,
  ): ReadonlyArray<string | V>;
}

const PLACEHOLDER = /\{(\w+)\}/g;

/** The translation layer over `messages`, sentences in the language `locale`. */
export function i18nOf(locale: Language, messages: Messages): I18n {
  const numbers = new Intl.NumberFormat(locale);
  const pluralRules = new Intl.PluralRules(locale);
  const fill = (text: string, params: Readonly<Record<string, string | number>> = {}) =>
    text.replace(PLACEHOLDER, (whole, name: string) => {
      const value = params[name];
      if (value === undefined) return whole;
      return typeof value === "number" ? numbers.format(value) : value;
    });
  const isKey = (key: string): key is MessageKey => key in messages;
  const lookup = (key: string): string => {
    const text = isKey(key) ? messages[key] : undefined;
    if (text === undefined) throw new Error(`Missing message: ${key}`);
    return text;
  };
  const split = <V extends object>(text: string, values: Readonly<Record<string, V>>) => {
    const parts: Array<string | V> = [];
    let from = 0;
    for (const match of text.matchAll(PLACEHOLDER)) {
      const value = match[1] === undefined ? undefined : values[match[1]];
      if (value === undefined) continue;
      parts.push(text.slice(from, match.index), value);
      from = match.index + match[0].length;
    }
    parts.push(text.slice(from));
    return parts.filter((part) => part !== "");
  };
  const pluralText = (key: string, count: number) => {
    const one = `${key}.one`;
    return lookup(pluralRules.select(count) === "one" && one in messages ? one : `${key}.other`);
  };
  return {
    locale,
    t: (key, ...args) => fill(lookup(key), args[0]),
    parts: <V extends object>(key: MessageKey, values: Readonly<Record<string, V>>) =>
      split(lookup(key), values),
    plural: (key, count, ...args) => fill(pluralText(key, count), { ...args[0], count }),
    pluralParts: <V extends object>(
      key: string,
      count: number,
      values: Readonly<Record<string, V>>,
    ) => split(fill(pluralText(key, count), { count }), values),
  };
}

/** The first of the reader's languages that J3 Bots has, by language when no region matches. */
export function resolveLocale(preferred: ReadonlyArray<string>): Language {
  for (const tag of preferred) {
    const exact = LANGUAGES.find((l) => l.toLowerCase() === tag.toLowerCase());
    if (exact) return exact;
    const language = tag.split("-")[0]?.toLowerCase();
    const sameLanguage = LANGUAGES.find((l) => l.split("-")[0]?.toLowerCase() === language);
    if (sameLanguage) return sameLanguage;
  }
  return "en";
}
