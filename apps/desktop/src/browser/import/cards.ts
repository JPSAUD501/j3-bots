// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  CARD_HOLDER_MAX,
  type CardFields,
  cardDigits,
  isCard,
  MAX_IMPORTED_CARDS,
} from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";
import { type CookieKeys, decryptValue } from "./chromiumCrypto.ts";
import { openCopy } from "./database.ts";

// The payment cards a Chromium browser fills forms with (decision 0146), as
// the person saved them there. Chromium keeps them in the profile's
// `Web Data`, in `credit_cards`: the name on the card, the expiry month and
// four-digit year as numbers, and the number in `card_number_encrypted`,
// encrypted as the profile's cookies are (`os_crypt`'s `EncryptString16`,
// UTF-8 under the same key), without a cookie's domain digest. Its security
// code, where Chromium keeps one, is in `local_stored_cvc` apart, and is
// never read. (Read in Chromium's source at ba9626c1,
// `components/autofill/core/browser/webdata/payments/payments_autofill_table.cc`
// and `components/os_crypt/async/common/encryptor.cc`.)
//
// Cards a Google account keeps (`masked_credit_cards`) have no number on
// this computer and are not brought in. Firefox's cards are not read.

/** What `credit_cards` holds of a card, its number still encrypted. */
const CardRow = Schema.Struct({
  name_on_card: Schema.String,
  expiration_month: Schema.Number,
  expiration_year: Schema.Number,
  encrypted_value: Schema.Uint8Array,
});
type CardRow = typeof CardRow.Type;

/** A profile's cards, their numbers still encrypted. */
export interface StoredCards {
  readonly rows: ReadonlyArray<CardRow>;
}

/** The cards of the Chromium profile in `folder`, as stored; none when it keeps none. */
export const readChromiumCards = Effect.fn("BrowserImport.chromiumCards")(function* (
  folder: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = path.join(folder, "Web Data");
  if (!(yield* fs.exists(file))) return Option.none<StoredCards>();
  const sql = yield* openCopy(file);
  const tables = yield* SqlSchema.findAll({
    Request: Schema.Void,
    Result: Schema.Struct({ name: Schema.String }),
    execute: () =>
      sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'credit_cards'`,
  })(undefined);
  if (tables.length === 0) return Option.none<StoredCards>();
  const rows = yield* SqlSchema.findAll({
    Request: Schema.Void,
    Result: CardRow,
    execute: () => sql`
      SELECT COALESCE(name_on_card, '') AS name_on_card,
        COALESCE(expiration_month, 0) AS expiration_month,
        COALESCE(expiration_year, 0) AS expiration_year,
        COALESCE(CAST(card_number_encrypted AS BLOB), X'') AS encrypted_value
      FROM credit_cards
      WHERE length(card_number_encrypted) > 0`,
  })(undefined);
  return rows.length === 0 ? Option.none<StoredCards>() : Option.some({ rows });
}, Effect.scoped);

const twoDigits = (month: number): string =>
  Number.isInteger(month) && month >= 1 && month <= 12 ? String(month).padStart(2, "0") : "";

const fourDigits = (year: number): string =>
  Number.isInteger(year) && year >= 2000 && year <= 2099 ? String(year) : "";

/**
 * `stored`'s cards opened with `keys`, each once, as many as one import
 * brings. A card whose number does not open, or is not a card number, is
 * left out; an expiry without its month or its year is left out with it.
 */
export const chromiumCards = (stored: StoredCards, keys: CookieKeys): ReadonlyArray<CardFields> => {
  const seen = new Set<string>();
  return stored.rows
    .flatMap((row): ReadonlyArray<CardFields> => {
      const opened = decryptValue({
        plain: "",
        encrypted: row.encrypted_value,
        domain: "",
        version: 0,
        keys,
      });
      const number = opened === null ? null : cardDigits(opened);
      if (number === null || seen.has(number)) return [];
      seen.add(number);
      const expiryMonth = twoDigits(row.expiration_month);
      const expiryYear = fourDigits(row.expiration_year);
      const both = expiryMonth !== "" && expiryYear !== "";
      const card: CardFields = {
        number,
        holder: row.name_on_card.trim().slice(0, CARD_HOLDER_MAX),
        expiryMonth: both ? expiryMonth : "",
        expiryYear: both ? expiryYear : "",
      };
      return isCard(card) ? [card] : [];
    })
    .slice(0, MAX_IMPORTED_CARDS);
};
