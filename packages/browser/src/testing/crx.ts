// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- the keys that sign a test package, which only node:crypto makes.
import * as NodeCrypto from "node:crypto";
import type { BrowserExtensionId } from "@j3-bots/contracts";
import { extensionIdOf } from "../extensions/manifest.ts";

/** A key pair, as `pair` makes one. */
export type KeyPair = NodeCrypto.KeyPairKeyObjectResult;

// Packages made here as the store makes one: signed by the extension's own
// key (RSA) and by a publisher's (ECDSA P-256), which stands for the store's.

export const pair = (kind: "rsa" | "ec") =>
  kind === "rsa"
    ? NodeCrypto.generateKeyPairSync("rsa", { modulusLength: 2048 })
    : NodeCrypto.generateKeyPairSync("ec", { namedCurve: "P-256" });

export const der = (keys: KeyPair) =>
  new Uint8Array(keys.publicKey.export({ type: "spki", format: "der" }));

const varint = (value: number): Array<number> => {
  const bytes: Array<number> = [];
  let rest = value;
  while (rest >= 0x80) {
    bytes.push((rest & 0x7f) | 0x80);
    rest = Math.floor(rest / 0x80);
  }
  bytes.push(rest);
  return bytes;
};

/** A length-delimited protocol-buffer field. */
const field = (number: number, bytes: Uint8Array) =>
  new Uint8Array([...varint(number * 8 + 2), ...varint(bytes.length), ...bytes]);

const concat = (...parts: ReadonlyArray<Uint8Array>) => {
  const out = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};

const u32 = (value: number) => {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, value, true);
  return bytes;
};

const sha256 = (bytes: Uint8Array) => NodeCrypto.createHash("sha256").update(bytes).digest();

/** The CRX3 package of `zip`, for the extension whose key is `own`, signed by `signers`. */
export const packageOf = (input: {
  readonly zip: Uint8Array;
  readonly own: KeyPair;
  readonly signers: ReadonlyArray<KeyPair>;
}) => {
  const signedData = field(1, new Uint8Array(sha256(der(input.own)).subarray(0, 16)));
  const message = concat(
    new TextEncoder().encode("CRX3 SignedData\x00"),
    u32(signedData.length),
    signedData,
    input.zip,
  );
  const proofs = input.signers.map((signer) =>
    field(
      signer.publicKey.asymmetricKeyType === "rsa" ? 2 : 3,
      concat(
        field(1, der(signer)),
        field(2, new Uint8Array(NodeCrypto.sign("sha256", message, signer.privateKey))),
      ),
    ),
  );
  const header = concat(...proofs, field(10000, signedData));
  return concat(new TextEncoder().encode("Cr24"), u32(3), u32(header.length), header, input.zip);
};

/** A key pair, and the SHA-256 of its public key in hex, as a publisher is named. */
export const publisherOf = (keys: KeyPair) => sha256(der(keys)).toString("hex");

/** The id of the extension whose key is `own`. */
export const idOf = (own: KeyPair): BrowserExtensionId => extensionIdOf(der(own));
