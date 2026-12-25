// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Language } from "@j3-bots/contracts";
import { i18nOf, type I18n, type Messages } from "@j3-bots/i18n";

/**
 * A window's sentences in one language (i18n/plugin.ts): the ones it can show
 * once it is up, and those only the code it loads later can.
 */
export interface Sentences {
  readonly default: Messages;
  readonly later: () => Promise<{ readonly default: Messages }>;
}

interface Held {
  /** Ends once the page can be drawn in the language. */
  readonly shown: Promise<I18n>;
  /** Fetches what is missing of the language, once. */
  readonly complete: () => Promise<unknown>;
}

const held = new Map<string, Held>();
/** From the first code loaded later on, a language comes whole: any of its sentences may show. */
let whole = false;

/** The sentences `part` names, in `locale`, fetched the first time they are read. */
export const readSentences = (
  part: string,
  locale: Language,
  load: () => Promise<Sentences>,
): Promise<I18n> => {
  const known = held.get(part);
  if (known !== undefined) return known.shown;
  // One object for the language's whole life: what comes later is added to it.
  const messages: Messages = {};
  const first = load().then((sentences) => {
    Object.assign(messages, sentences.default);
    return sentences;
  });
  let completing: Promise<unknown> | null = null;
  const complete = () =>
    (completing ??= first
      .then(({ later }) => later())
      .then(
        (rest) => Object.assign(messages, rest.default),
        (error: unknown) => {
          completing = null;
          throw error;
        },
      ));
  const shown = (whole ? complete() : first).then(() => i18nOf(locale, messages));
  held.set(part, { shown, complete });
  // One that failed is fetched again the next time it is read.
  shown.catch(() => held.delete(part));
  return shown;
};

/**
 * Ends once every sentence code loaded later can show is here, in each
 * language the page has read: that code runs after it (lib/deferred.tsx).
 */
export const completeSentences = (): Promise<unknown> => {
  whole = true;
  return Promise.all([...held.values()].map(({ complete }) => complete()));
};
