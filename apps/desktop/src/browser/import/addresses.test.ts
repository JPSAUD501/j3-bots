// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- the fixtures are written as the browsers write them
import { DatabaseSync } from "node:sqlite";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import type { AddressFields } from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { readChromiumAddresses, readFirefoxAddresses } from "./addresses.ts";

// Made-up profiles, written as each browser writes its files.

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

const ANA: AddressFields = {
  ...EMPTY,
  name: "Ana Souza",
  organization: "Example Books",
  streetAddress: "12 Example Street\nApartment 3",
  neighborhood: "Centro",
  city: "Springfield",
  region: "SP",
  postalCode: "01000-000",
  country: "BR",
  phone: "+55 11 5555-0100",
  email: "ana@example.com",
};

const profileFolder = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.makeTempDirectoryScoped();
});

/** A `Web Data` of Chromium 134 or later, its fields in `address_type_tokens`; or of 113 to 133. */
const writeWebData = Effect.fn(function* (folder: string, version: "current" | "older") {
  const path = yield* Path.Path;
  const db = new DatabaseSync(path.join(folder, "Web Data"));
  const tokens = version === "current" ? "address_type_tokens" : "local_addresses_type_tokens";
  db.exec(`
    CREATE TABLE meta (key LONGVARCHAR NOT NULL UNIQUE PRIMARY KEY, value LONGVARCHAR);
    CREATE TABLE ${tokens} (guid VARCHAR, type INTEGER, value VARCHAR,
      verification_status INTEGER DEFAULT 0, observations BLOB, PRIMARY KEY (guid, type));
    CREATE TABLE autofill (name VARCHAR, value VARCHAR, value_lower VARCHAR,
      date_created INTEGER DEFAULT 0, date_last_used INTEGER DEFAULT 0, count INTEGER DEFAULT 1);
  `);
  const insert = db.prepare(`INSERT INTO ${tokens} (guid, type, value) VALUES (?, ?, ?)`);
  const rows: ReadonlyArray<readonly [string, number, string]> = [
    // An address with every field J3 Bots keeps, and parts of its name too.
    ["a1", 7, "Ana  Souza"],
    ["a1", 3, "Ana"],
    ["a1", 5, "Souza"],
    ["a1", 60, "Example Books"],
    ["a1", 77, "12 Example Street\n\nApartment 3 "],
    ["a1", 81, "Centro"],
    ["a1", 33, "Springfield"],
    ["a1", 34, "SP"],
    ["a1", 35, "01000-000"],
    ["a1", 36, "br"],
    ["a1", 14, "+55 11 5555-0100"],
    ["a1", 9, "ana@example.com"],
    // Fields no form of J3 Bots fills: the house number alone, a sorting code.
    ["a1", 80, "12"],
    ["a1", 82, "X1"],
    // One whose full name is empty: its parts make it.
    ["b2", 7, ""],
    ["b2", 3, "Bruno"],
    ["b2", 5, "Lima"],
    ["b2", 33, "Shelbyville"],
    ["b2", 36, "Neverland"],
    // The same address as the first, kept twice.
    ["c3", 7, "Ana Souza"],
    ["c3", 60, "Example Books"],
    ["c3", 77, "12 Example Street\nApartment 3"],
    ["c3", 81, "Centro"],
    ["c3", 33, "Springfield"],
    ["c3", 34, "SP"],
    ["c3", 35, "01000-000"],
    ["c3", 36, "BR"],
    ["c3", 14, "+55 11 5555-0100"],
    ["c3", 9, "ana@example.com"],
    // One with no field J3 Bots keeps.
    ["d4", 80, "7"],
  ];
  for (const [guid, type, value] of rows) insert.run(guid, type, value);
  // A word the person typed in some form: not an address.
  db.prepare("INSERT INTO autofill (name, value, value_lower) VALUES (?, ?, ?)").run(
    "city",
    "Ogdenville",
    "ogdenville",
  );
  db.close();
});

describe("a Chromium profile's addresses", () => {
  for (const version of ["current", "older"] as const)
    it.effect(`gives each once, as J3 Bots keeps them (${version} Web Data)`, () =>
      Effect.gen(function* () {
        const folder = yield* profileFolder;
        yield* writeWebData(folder, version);
        assert.deepStrictEqual(yield* readChromiumAddresses(folder), [
          ANA,
          { ...EMPTY, name: "Bruno Lima", city: "Shelbyville" },
        ]);
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
    );

  it.effect("gives none from a profile with no Web Data", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* readChromiumAddresses(yield* profileFolder), []);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});

/** Firefox's addresses: some in `autofill-profiles.json`, some in `autofill.db`, one in both. */
const writeFirefoxAddresses = Effect.fn(function* (folder: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* fs.writeFileString(
    path.join(folder, "autofill-profiles.json"),
    JSON.stringify({
      version: 1,
      addresses: [
        {
          guid: "f1",
          version: 1,
          "given-name": "Ana",
          "family-name": "Souza",
          organization: "Example Books",
          "street-address": "12 Example Street\nApartment 3",
          "address-level3": "Centro",
          "address-level2": "Springfield",
          "address-level1": "SP",
          "postal-code": "01000-000",
          country: "BR",
          tel: "+55 11 5555-0100",
          email: "ana@example.com",
          timesUsed: 3,
        },
        // Deleted, and kept until it syncs.
        { guid: "f2", deleted: true, name: "Carla Dias", "address-level2": "Capital City" },
        // A field that is not text is not kept.
        { guid: "f3", name: "Bruno Lima", "postal-code": 12345, country: "Atlantis" },
        "not an address",
      ],
      creditCards: [{ guid: "c1", "cc-name": "Ana Souza", "cc-number-encrypted": "..." }],
    }),
  );
  const db = new DatabaseSync(path.join(folder, "autofill.db"));
  db.exec(`
    CREATE TABLE addresses_data (
      guid TEXT NOT NULL PRIMARY KEY, name TEXT NOT NULL, organization TEXT NOT NULL,
      street_address TEXT NOT NULL, address_level3 TEXT NOT NULL, address_level2 TEXT NOT NULL,
      address_level1 TEXT NOT NULL, postal_code TEXT NOT NULL, country TEXT NOT NULL,
      tel TEXT NOT NULL, email TEXT NOT NULL, time_created INTEGER NOT NULL,
      time_last_used INTEGER, time_last_modified INTEGER NOT NULL, times_used INTEGER NOT NULL,
      sync_change_counter INTEGER NOT NULL DEFAULT 1);
  `);
  const insert = db.prepare(`
    INSERT INTO addresses_data VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, 0, 0, 1)`);
  // The first address again, as Firefox copied it into its new store.
  insert.run(
    "f1",
    "Ana Souza",
    "Example Books",
    "12 Example Street\nApartment 3",
    "Centro",
    "Springfield",
    "SP",
    "01000-000",
    "BR",
    "+55 11 5555-0100",
    "ana@example.com",
  );
  insert.run("f4", "Dora Reis", "", "3 Sample Road", "", "Ogdenville", "", "", "US", "", "");
  db.close();
});

describe("a Firefox profile's addresses", () => {
  it.effect("gives each from both its stores once, and none deleted", () =>
    Effect.gen(function* () {
      const folder = yield* profileFolder;
      yield* writeFirefoxAddresses(folder);
      assert.deepStrictEqual(yield* readFirefoxAddresses(folder), [
        ANA,
        { ...EMPTY, name: "Bruno Lima" },
        {
          ...EMPTY,
          name: "Dora Reis",
          streetAddress: "3 Sample Road",
          city: "Ogdenville",
          country: "US",
        },
      ]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("gives none from a profile that keeps none", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* readFirefoxAddresses(yield* profileFolder), []);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
