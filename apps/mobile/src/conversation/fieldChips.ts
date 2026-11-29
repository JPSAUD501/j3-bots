// SPDX-License-Identifier: AGPL-3.0-or-later
import type { DraftFile } from "@j3-bots/client-runtime";
import {
  FILE_MARK,
  type IndexedQuote,
  PAGE_MARK,
  pageKey,
  QUOTE_MARK,
  quoteKey,
} from "@j3-bots/client-runtime/presentation";
import type { AskedPage } from "@j3-bots/contracts";

/**
 * A chip of the field, as a tap on it tells: a file by its key, a passage
 * the draft quotes by its index among the draft's quotes, or a page it asks
 * about by its index among its pages.
 */
export type FieldChip =
  | { readonly _tag: "file"; readonly key: string }
  | { readonly _tag: "quote"; readonly index: number }
  | { readonly _tag: "page"; readonly index: number };

export interface PlacedChip {
  readonly key: string;
  readonly chip: FieldChip;
}

/**
 * The field's chips, in the order of their marks in `value`, each with the
 * key the field and the draft know it by.
 */
export const chipsIn = (
  value: string,
  files: ReadonlyArray<DraftFile>,
  quotes: ReadonlyArray<IndexedQuote>,
  pages: ReadonlyArray<AskedPage>,
): ReadonlyArray<PlacedChip> => {
  const next = { file: 0, quote: 0, page: 0 };
  return Array.from(value).flatMap((char): ReadonlyArray<PlacedChip> => {
    if (char === FILE_MARK) {
      const file = files[next.file++];
      return file === undefined ? [] : [{ key: file.key, chip: { _tag: "file", key: file.key } }];
    }
    if (char === QUOTE_MARK) {
      const quote = quotes[next.quote++];
      return quote === undefined
        ? []
        : [{ key: quoteKey(quote.quote), chip: { _tag: "quote", index: quote.index } }];
    }
    if (char === PAGE_MARK) {
      const index = next.page++;
      const page = pages[index];
      return page === undefined ? [] : [{ key: pageKey(page), chip: { _tag: "page", index } }];
    }
    return [];
  });
};
