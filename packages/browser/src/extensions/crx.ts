// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- a package's signatures and keys are checked by node:crypto.
import * as NodeCrypto from "node:crypto";
import type { BrowserExtensionId } from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { extensionIdOf, extensionIdOfPrefix } from "./manifest.ts";

// A CRX3 package, the file the Chrome Web Store serves an extension in,
// checked as Chromium checks one it installs from the store (**Read**:
// `components/crx_file/crx_verifier.cc` and `crx3.proto`, Chromium
// ceb0caaad899b1fa84dab5848551b2b568aacc6e, format `CRX3_WITH_PUBLISHER_PROOF`):
//
//   "Cr24" | version 3 | header size | header | zip
//
// The header holds the extension's id, 16 bytes, and proofs, each a public
// key and its signature, RSA or ECDSA with SHA-256, over
// "CRX3 SignedData\0" | size of the id's message | the id's message | zip.
// One proof's key must be the id's own, the publisher's must be among them,
// and every proof must hold. What passes is the zip and the extension's key,
// which the install writes into its manifest.

/** Why a package is not one J3 Bots installs. */
export class CrxRejected extends Schema.TaggedError<CrxRejected>()("CrxRejected", {
  /**
   * - `format`: not a CRX3 package, or one whose header can't be read.
   * - `id`: the package is another extension's, or no proof is by its own key.
   * - `publisher`: no proof is by the publisher's key.
   * - `signature`: a proof does not hold for the package.
   */
  reason: Schema.Literals(["format", "id", "publisher", "signature"]),
  detail: Schema.String,
}) {
  override get message(): string {
    return `The extension's package was refused (${this.reason}): ${this.detail}`;
  }
}

/**
 * The SHA-256 of the Chrome Web Store's publisher key, DER
 * `SubjectPublicKeyInfo` ("ecdsa_2017_public"), as `kPublisherKeyHash`.
 */
export const CHROME_WEB_STORE_PUBLISHER =
  "61f7f2a6bfcf74cd0bc1fe2497cc9b04254c658f79f2145392867ea8366367cf";

/** A package that passed: the extension's id, its key (DER SPKI) and its zip. */
export interface VerifiedCrx {
  readonly id: BrowserExtensionId;
  readonly key: Uint8Array;
  readonly archive: Uint8Array;
}

const MAGIC = [0x43, 0x72, 0x32, 0x34]; // "Cr24"
const SIGNATURE_CONTEXT = new TextEncoder().encode("CRX3 SignedData\x00");
/** Zip's end-of-directory tokens, which a header must not hold: an unzip could start there. */
const ZIP_TOKENS = [
  [0x50, 0x4b, 0x05, 0x06],
  [0x50, 0x4b, 0x06, 0x07],
  [0x50, 0x4b, 0x06, 0x06],
];

interface Field {
  readonly number: number;
  readonly bytes: Uint8Array;
}

/**
 * The length-delimited fields of a protocol-buffer message, in order; a
 * varint field is read past. `null` for bytes that are no message.
 */
const fieldsOf = (message: Uint8Array): ReadonlyArray<Field> | null => {
  const fields: Array<Field> = [];
  let at = 0;
  const varint = (): number | null => {
    let value = 0;
    for (let shift = 0; shift < 35; shift += 7) {
      const byte = message[at];
      if (byte === undefined) return null;
      at += 1;
      value += (byte & 0x7f) * 2 ** shift;
      if ((byte & 0x80) === 0) return value;
    }
    return null;
  };
  while (at < message.length) {
    const tag = varint();
    if (tag === null) return null;
    const wire = tag % 8;
    if (wire === 0) {
      if (varint() === null) return null;
    } else if (wire === 2) {
      const length = varint();
      if (length === null || at + length > message.length) return null;
      fields.push({ number: Math.floor(tag / 8), bytes: message.subarray(at, at + length) });
      at += length;
    } else return null;
  }
  return fields;
};

/** The last field `number` of `fields`, as protocol buffers read a repeated scalar. */
const last = (fields: ReadonlyArray<Field>, number: number) =>
  fields.findLast((field) => field.number === number)?.bytes;

const holds = (bytes: Uint8Array, token: ReadonlyArray<number>) =>
  bytes.some((_, at) => token.every((byte, offset) => bytes[at + offset] === byte));

const littleEndian32 = (bytes: Uint8Array, at: number) =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(at, true);

const sha256Hex = (bytes: Uint8Array) =>
  NodeCrypto.createHash("sha256").update(bytes).digest("hex");

/**
 * Checks `file` as the CRX3 package of extension `id`, with a proof by
 * `publisher` (the SHA-256 of its key, in hex: `CHROME_WEB_STORE_PUBLISHER`
 * for the store's), and answers what it holds.
 */
export const verifyCrx = Effect.fn("extensions.verifyCrx")(function* (
  file: Uint8Array,
  expected: { readonly id: BrowserExtensionId; readonly publisher: string },
) {
  const rejected = (reason: CrxRejected["reason"], detail: string) =>
    Effect.fail(new CrxRejected({ reason, detail }));
  if (file.length < 12 || MAGIC.some((byte, at) => file[at] !== byte))
    return yield* rejected("format", "It is not a CRX package.");
  if (littleEndian32(file, 4) !== 3) return yield* rejected("format", "It is not a CRX3 package.");
  const headerEnd = 12 + littleEndian32(file, 8);
  if (headerEnd > file.length) return yield* rejected("format", "Its header runs past its end.");
  const header = file.subarray(12, headerEnd);
  if (ZIP_TOKENS.some((token) => holds(header, token)))
    return yield* rejected("format", "Its header holds a zip's directory token.");
  const archive = file.subarray(headerEnd);

  const fields = fieldsOf(header);
  const signedData = fields === null ? undefined : last(fields, 10000);
  if (fields === null || signedData === undefined)
    return yield* rejected("format", "Its header can't be read.");
  const signed = fieldsOf(signedData);
  const crxId = signed === null ? undefined : last(signed, 1);
  if (crxId === undefined || crxId.length !== 16)
    return yield* rejected("format", "Its signed data names no extension.");
  const id = extensionIdOfPrefix(crxId);
  if (id !== expected.id)
    return yield* rejected("id", `It is the package of ${id}, not of ${expected.id}.`);

  const proofs: Array<{
    readonly rsa: boolean;
    readonly key: Uint8Array;
    readonly signature: Uint8Array;
  }> = [];
  for (const field of fields) {
    if (field.number !== 2 && field.number !== 3) continue;
    const parts = fieldsOf(field.bytes);
    const key = parts === null ? undefined : last(parts, 1);
    const signature = parts === null ? undefined : last(parts, 2);
    if (key === undefined || signature === undefined)
      return yield* rejected("format", "A proof has no key or no signature.");
    proofs.push({ rsa: field.number === 2, key, signature });
  }
  const own = proofs.find((proof) => extensionIdOf(proof.key) === id);
  if (own === undefined) return yield* rejected("id", "No proof is by the extension's own key.");
  if (!proofs.some((proof) => sha256Hex(proof.key) === expected.publisher))
    return yield* rejected("publisher", "No proof is by the publisher's key.");

  const size = new Uint8Array(4);
  new DataView(size.buffer).setUint32(0, signedData.length, true);
  const message = [SIGNATURE_CONTEXT, size, signedData, archive];
  for (const proof of proofs) {
    const key = yield* Effect.try({
      try: () =>
        NodeCrypto.createPublicKey({ key: Buffer.from(proof.key), format: "der", type: "spki" }),
      catch: () => new CrxRejected({ reason: "signature", detail: "A proof's key can't be read." }),
    });
    if (key.asymmetricKeyType !== (proof.rsa ? "rsa" : "ec"))
      return yield* rejected("signature", "A proof's key is not of its kind.");
    // RSA with PKCS #1 v1.5 padding, Node's default, as Chromium's `RSA_PKCS1_SHA256`;
    // ECDSA with a DER signature, as Chromium's `ECDSA_SHA256`.
    const verifier = NodeCrypto.createVerify("sha256");
    for (const part of message) verifier.update(part);
    if (!verifier.verify(key, proof.signature))
      return yield* rejected("signature", "A proof does not hold for the package.");
  }
  return { id, key: own.key, archive } satisfies VerifiedCrx;
});
