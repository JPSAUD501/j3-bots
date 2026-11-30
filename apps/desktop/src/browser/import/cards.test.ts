// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- the fixtures are written as the browsers write them
import * as NodeCrypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import { chromiumCards, readChromiumCards } from "./cards.ts";
import { keyVersionsOf } from "./chromium.ts";
import { deriveKey, ITERATIONS, IV, LINUX_FALLBACK_PASSWORD } from "./chromiumCrypto.ts";

// A made-up profile, written as Chromium writes its `Web Data`. The card
// numbers are test numbers no bank issues.

/** A made-up password a keyring would keep for the browser. */
const KEYRING_PASSWORD = "a made-up keyring password";

/** A card number as Chromium encrypts it: under the key its version names, with no domain digest. */
const encrypted = (prefix: "v10" | "v11", password: string, value: string) => {
  const cipher = NodeCrypto.createCipheriv(
    "aes-128-cbc",
    deriveKey(password, ITERATIONS.linux),
    IV,
  );
  return Buffer.concat([
    Buffer.from(prefix, "latin1"),
    cipher.update(Buffer.from(value)),
    cipher.final(),
  ]);
};

const writeWebData = Effect.fn(function* (folder: string) {
  const path = yield* Path.Path;
  const db = new DatabaseSync(path.join(folder, "Web Data"));
  db.exec(`
    CREATE TABLE credit_cards (guid VARCHAR PRIMARY KEY, name_on_card VARCHAR,
      expiration_month INTEGER, expiration_year INTEGER, card_number_encrypted BLOB,
      date_modified INTEGER NOT NULL DEFAULT 0, use_count INTEGER NOT NULL DEFAULT 0,
      use_date INTEGER NOT NULL DEFAULT 0, billing_address_id VARCHAR, nickname VARCHAR,
      is_user_confirmed INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE local_stored_cvc (guid VARCHAR PRIMARY KEY NOT NULL, value_encrypted VARCHAR NOT NULL,
      last_updated_timestamp INTEGER NOT NULL);
    CREATE TABLE masked_credit_cards (id VARCHAR, name_on_card VARCHAR, network VARCHAR,
      last_four VARCHAR, exp_month INTEGER DEFAULT 0, exp_year INTEGER DEFAULT 0);
  `);
  const insert = db.prepare(
    `INSERT INTO credit_cards (guid, name_on_card, expiration_month, expiration_year, card_number_encrypted)
     VALUES (?, ?, ?, ?, ?)`,
  );
  insert.run("c1", "Ana Souza ", 4, 2029, encrypted("v11", KEYRING_PASSWORD, "4111111111111111"));
  // Saved where no keyring was there, with no expiry.
  insert.run("c2", "", 0, 0, encrypted("v10", LINUX_FALLBACK_PASSWORD, "5555 5555 5555 4444"));
  // The same card again, and a number that fails its check: left out.
  insert.run("c3", "Ana", 4, 2029, encrypted("v11", KEYRING_PASSWORD, "4111111111111111"));
  insert.run("c4", "Ana", 4, 2029, encrypted("v11", KEYRING_PASSWORD, "4111111111111112"));
  // A month without its year: the card comes, without an expiry.
  insert.run("c5", "Bruno Lima", 7, 0, encrypted("v11", KEYRING_PASSWORD, "378282246310005"));
  db.prepare("INSERT INTO local_stored_cvc VALUES (?, ?, ?)").run("c1", "v10-not-read", 0);
  // A Google account's card: no number on this computer.
  db.prepare("INSERT INTO masked_credit_cards (id, last_four) VALUES (?, ?)").run("m1", "1881");
  db.close();
});

const profileFolder = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.makeTempDirectoryScoped();
});

describe("a Chromium profile's cards", () => {
  it.effect("are counted without being opened, and say which keys open them", () =>
    Effect.gen(function* () {
      const folder = yield* profileFolder;
      yield* writeWebData(folder);
      const stored = Option.getOrThrow(yield* readChromiumCards(folder));
      assert.lengthOf(stored.rows, 5);
      assert.deepStrictEqual([...keyVersionsOf(stored)].toSorted(), ["v10", "v11"]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "open only with the keys they were encrypted with, each card once, never its code",
    () =>
      Effect.gen(function* () {
        const folder = yield* profileFolder;
        yield* writeWebData(folder);
        const stored = Option.getOrThrow(yield* readChromiumCards(folder));
        const fallback = deriveKey(LINUX_FALLBACK_PASSWORD, ITERATIONS.linux);
        assert.deepStrictEqual(chromiumCards(stored, { v10: fallback, v11: null }), [
          { number: "5555555555554444", holder: "", expiryMonth: "", expiryYear: "" },
        ]);
        assert.deepStrictEqual(
          chromiumCards(stored, {
            v10: fallback,
            v11: deriveKey(KEYRING_PASSWORD, ITERATIONS.linux),
          }),
          [
            {
              number: "4111111111111111",
              holder: "Ana Souza",
              expiryMonth: "04",
              expiryYear: "2029",
            },
            { number: "5555555555554444", holder: "", expiryMonth: "", expiryYear: "" },
            { number: "378282246310005", holder: "Bruno Lima", expiryMonth: "", expiryYear: "" },
          ],
        );
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("are none where the profile keeps no cards", () =>
    Effect.gen(function* () {
      const folder = yield* profileFolder;
      assert.isTrue(Option.isNone(yield* readChromiumCards(folder)));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
