// SPDX-License-Identifier: AGPL-3.0-or-later
import { type AddressFields, isAddress, MAX_IMPORTED_ADDRESSES } from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";
import type * as SqlClient from "effect/sql/SqlClient";
import { openCopy } from "./database.ts";

// The addresses another browser fills forms with (decision 0144), as the
// person saved them there. None of them is encrypted.
//
// Chromium keeps them in the profile's `Web Data`, a SQLite database: since
// its version 134 in `addresses`, a row each, and `address_type_tokens`, a
// row for each field (`type`, a number of Chromium's `FieldType`, and its
// `value`); from 113 to 133 the same columns in `local_addresses` and
// `local_addresses_type_tokens`, with the addresses kept in the person's
// Google Account apart, in `contact_info_type_tokens` (Read in Chromium's
// source at 953adf53, `address_autofill_table.cc` and `field_types.h`). The
// country is a region code (`US`).
//
// Firefox keeps them in `autofill-profiles.json`, under `addresses`, each
// field under the name a form's `autocomplete` gives it (Read in Firefox's
// source at 23478a78, `FormAutofillStorageBase.sys.mjs`), and copies them
// into `autofill.db` (`addresses_data`) as it moves to the store of Mozilla's
// application-services (Read there at 5e4145e5,
// `components/autofill/sql/create_shared_schema.sql`). Both are read, and an
// address in both is brought once.

/** An address's fields as another browser gave them, any of them left out. */
type Found = Partial<Record<keyof AddressFields, string>>;

const EMPTY: AddressFields = {
  name: "",
  organization: "",
  streetAddress: "",
  neighborhood: "",
  city: "",
  region: "",
  postalCode: "",
  country: "",
  phone: "",
  email: "",
};

/** `found` as J3 Bots keeps an address: space around each field and empty street lines out, the country a region code or nothing. */
const addressOf = (found: Found): AddressFields => {
  const trimmed = (text: string | undefined) => (text ?? "").trim();
  const country = trimmed(found.country).toUpperCase();
  return {
    ...EMPTY,
    name: trimmed(found.name).replace(/\s+/g, " "),
    organization: trimmed(found.organization),
    streetAddress: (found.streetAddress ?? "")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line !== "")
      .join("\n"),
    neighborhood: trimmed(found.neighborhood),
    city: trimmed(found.city),
    region: trimmed(found.region),
    postalCode: trimmed(found.postalCode),
    country: /^[A-Z]{2}$/.test(country) ? country : "",
    phone: trimmed(found.phone),
    email: trimmed(found.email),
  };
};

/**
 * The addresses of `found` J3 Bots keeps, each once, in their order there:
 * one with no field, or a field longer than a secret takes, is left out.
 * At most as many as one import saves.
 */
const uniqueAddresses = (found: ReadonlyArray<Found>): ReadonlyArray<AddressFields> => {
  const seen = new Set<string>();
  const kept: Array<AddressFields> = [];
  for (const each of found) {
    const address = addressOf(each);
    const key = JSON.stringify(address);
    if (!isAddress(address) || seen.has(key)) continue;
    seen.add(key);
    kept.push(address);
    if (kept.length === MAX_IMPORTED_ADDRESSES) break;
  }
  return kept;
};

const tablesOf = (sql: SqlClient.SqlClient) =>
  Effect.map(
    SqlSchema.findAll({
      Request: Schema.Void,
      Result: Schema.Struct({ name: Schema.String }),
      execute: () => sql`SELECT name FROM sqlite_master WHERE type = 'table'`,
    })(undefined),
    (rows) => new Set(rows.map((row) => row.name)),
  );

// ---------------------------------------------------------------------------
// Chromium

/** The fields J3 Bots keeps, by the number of Chromium's `FieldType` that holds each. */
const CHROMIUM_FIELDS: ReadonlyMap<number, keyof AddressFields> = new Map([
  [7, "name"], // NAME_FULL
  [60, "organization"], // COMPANY_NAME
  [77, "streetAddress"], // ADDRESS_HOME_STREET_ADDRESS
  [81, "neighborhood"], // ADDRESS_HOME_DEPENDENT_LOCALITY
  [33, "city"], // ADDRESS_HOME_CITY
  [34, "region"], // ADDRESS_HOME_STATE
  [35, "postalCode"], // ADDRESS_HOME_ZIP
  [36, "country"], // ADDRESS_HOME_COUNTRY
  [14, "phone"], // PHONE_HOME_WHOLE_NUMBER
  [9, "email"], // EMAIL_ADDRESS
]);
/** NAME_FIRST, NAME_MIDDLE and NAME_LAST: the name from its parts, where the full one is empty. */
const NAME_PARTS = [3, 4, 5] as const;

const TokenRow = Schema.Struct({ guid: Schema.String, type: Schema.Number, value: Schema.String });
type TokenRow = typeof TokenRow.Type;

/** The addresses `rows`, the fields of each, hold. */
const chromiumAddresses = (rows: ReadonlyArray<TokenRow>): ReadonlyArray<AddressFields> => {
  const byAddress = new Map<string, Map<number, string>>();
  for (const row of rows) {
    const fields = byAddress.get(row.guid) ?? new Map<number, string>();
    fields.set(row.type, row.value);
    byAddress.set(row.guid, fields);
  }
  return uniqueAddresses(
    [...byAddress.values()].map((fields) => {
      const found: Found = {};
      for (const [type, field] of CHROMIUM_FIELDS) {
        const value = fields.get(type);
        if (value !== undefined) found[field] = value;
      }
      if ((found.name ?? "").trim() === "")
        found.name = NAME_PARTS.map((type) => fields.get(type) ?? "").join(" ");
      return found;
    }),
  );
};

/** The tables of `Web Data` that hold addresses' fields, the ones of its version. */
const CHROMIUM_TOKEN_TABLES = [
  "address_type_tokens",
  "local_addresses_type_tokens",
  "contact_info_type_tokens",
];

/** The addresses of the Chromium profile in `folder`: none when it keeps none. */
export const readChromiumAddresses = Effect.fn("BrowserImport.chromiumAddresses")(function* (
  folder: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = path.join(folder, "Web Data");
  if (!(yield* fs.exists(file))) return [];
  const sql = yield* openCopy(file);
  const tables = yield* tablesOf(sql);
  const types = [...CHROMIUM_FIELDS.keys(), ...NAME_PARTS];
  const rows: Array<TokenRow> = [];
  for (const table of CHROMIUM_TOKEN_TABLES) {
    if (!tables.has(table)) continue;
    rows.push(
      ...(yield* SqlSchema.findAll({
        Request: Schema.Void,
        Result: TokenRow,
        execute: () => sql`
          SELECT guid, type, CAST(value AS TEXT) AS value FROM ${sql.unsafe(table)}
          WHERE ${sql.in("type", types)} AND value IS NOT NULL`,
      })(undefined)),
    );
  }
  return chromiumAddresses(rows);
}, Effect.scoped);

// ---------------------------------------------------------------------------
// Firefox

/** A field of an address in `autofill-profiles.json`: text, or anything else, which is not kept. */
const Field = Schema.optionalKey(Schema.Unknown);
const FirefoxRecord = Schema.Struct({
  deleted: Field,
  name: Field,
  "given-name": Field,
  "additional-name": Field,
  "family-name": Field,
  organization: Field,
  "street-address": Field,
  "address-level3": Field,
  "address-level2": Field,
  "address-level1": Field,
  "postal-code": Field,
  country: Field,
  tel: Field,
  email: Field,
});
type FirefoxRecord = typeof FirefoxRecord.Type;
const decodeProfilesFile = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({ addresses: Schema.optionalKey(Schema.Array(Schema.Unknown)) }),
  ),
);
const decodeRecord = Schema.decodeUnknownOption(FirefoxRecord);

const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** An address of `autofill-profiles.json`; none for one deleted, whose record stays until it syncs. */
const firefoxAddress = (record: FirefoxRecord): ReadonlyArray<Found> =>
  record.deleted === true
    ? []
    : [
        {
          name:
            text(record.name).trim() !== ""
              ? text(record.name)
              : [record["given-name"], record["additional-name"], record["family-name"]]
                  .map(text)
                  .join(" "),
          organization: text(record.organization),
          streetAddress: text(record["street-address"]),
          neighborhood: text(record["address-level3"]),
          city: text(record["address-level2"]),
          region: text(record["address-level1"]),
          postalCode: text(record["postal-code"]),
          country: text(record.country),
          phone: text(record.tel),
          email: text(record.email),
        },
      ];

/** The addresses an `autofill-profiles.json` holds; none when it is not one. */
const firefoxJsonAddresses = (json: string): ReadonlyArray<Found> =>
  Option.match(decodeProfilesFile(json), {
    onNone: () => [],
    onSome: ({ addresses = [] }) =>
      addresses.flatMap((raw) =>
        Option.match(decodeRecord(raw), { onNone: () => [], onSome: firefoxAddress }),
      ),
  });

const FirefoxRow = Schema.Struct({
  name: Schema.String,
  organization: Schema.String,
  street_address: Schema.String,
  address_level3: Schema.String,
  address_level2: Schema.String,
  address_level1: Schema.String,
  postal_code: Schema.String,
  country: Schema.String,
  tel: Schema.String,
  email: Schema.String,
});

/** The addresses of the Firefox profile in `folder`, from both its stores: none when it keeps none. */
export const readFirefoxAddresses = Effect.fn("BrowserImport.firefoxAddresses")(function* (
  folder: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const found: Array<Found> = [];
  const json = path.join(folder, "autofill-profiles.json");
  if (yield* fs.exists(json)) found.push(...firefoxJsonAddresses(yield* fs.readFileString(json)));
  const database = path.join(folder, "autofill.db");
  if (yield* fs.exists(database)) {
    const sql = yield* openCopy(database);
    if ((yield* tablesOf(sql)).has("addresses_data")) {
      const rows = yield* SqlSchema.findAll({
        Request: Schema.Void,
        Result: FirefoxRow,
        execute: () => sql`
          SELECT name, organization, street_address, address_level3, address_level2,
            address_level1, postal_code, country, tel, email
          FROM addresses_data`,
      })(undefined);
      found.push(
        ...rows.map((row): Found => ({
          name: row.name,
          organization: row.organization,
          streetAddress: row.street_address,
          neighborhood: row.address_level3,
          city: row.address_level2,
          region: row.address_level1,
          postalCode: row.postal_code,
          country: row.country,
          phone: row.tel,
          email: row.email,
        })),
      );
    }
  }
  return uniqueAddresses(found);
}, Effect.scoped);
