// SPDX-License-Identifier: AGPL-3.0-or-later
import { SecretId } from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SecureRandom from "effect/crypto/SecureRandom";

const ID_ALPHABET = "abcdefghijklmnopqrstuvwxyz234567";
const ID_LENGTH = 24;

/** A new secret's id, from `bytes` random bytes: 120 bits, in the alphabet the contract takes. */
const secretIdOf = (bytes: Uint8Array): SecretId =>
  Schema.decodeSync(SecretId)(
    `sec_${Array.from(bytes.subarray(0, ID_LENGTH), (byte) => ID_ALPHABET.charAt(byte & 31)).join("")}`,
  );

/** A new secret's id, minted on the client so a request can be sent again as it stands. */
export const newSecretId = (random: SecureRandom.SecureRandom["Service"]) =>
  random.randomBytes(ID_LENGTH).pipe(Effect.map(secretIdOf));
