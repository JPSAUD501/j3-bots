// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Intl formatters, each made once per locale and options and kept. Making one
 * is among the slowest things the language runtime does (V8 and Hermes load
 * the locale's data for it), and a timeline formats a time on every row: made
 * per call, the formatters were a large part of opening a conversation.
 *
 * A formatter is immutable, so sharing one is safe. The keys come from the few
 * locales, time zones and option sets the clients use; past `KEPT` of a kind
 * the oldest goes, so a long session that changes its language or zone
 * many times still keeps a bounded set.
 */

const KEPT = 64;

/** Makes formatters of one kind through `make`, keeping the last `KEPT` asked for. */
function kept<Options extends object, Formatter>(
  make: (locale: string | undefined, options: Options | undefined) => Formatter,
): (locale: string | undefined, options?: Options) => Formatter {
  const byKey = new Map<string, Formatter>();
  return (locale, options) => {
    const key = `${locale ?? ""}\u0000${JSON.stringify(options ?? {})}`;
    const found = byKey.get(key);
    if (found !== undefined) {
      // Most recently used last, so the first key is the one to let go.
      byKey.delete(key);
      byKey.set(key, found);
      return found;
    }
    const made = make(locale, options);
    byKey.set(key, made);
    if (byKey.size > KEPT) {
      const oldest = byKey.keys().next();
      if (oldest.done !== true) byKey.delete(oldest.value);
    }
    return made;
  };
}

export const dateTimeFormat = kept(
  (locale, options: Intl.DateTimeFormatOptions | undefined) =>
    new Intl.DateTimeFormat(locale, options),
);

export const numberFormat = kept(
  (locale, options: Intl.NumberFormatOptions | undefined) => new Intl.NumberFormat(locale, options),
);

export const listFormat = kept(
  (locale, options: Intl.ListFormatOptions | undefined) => new Intl.ListFormat(locale, options),
);
