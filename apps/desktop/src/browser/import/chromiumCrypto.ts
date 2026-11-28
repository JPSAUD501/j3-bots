// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- Chromium's cookie encryption is AES-128-CBC under a PBKDF2 key, which only node:crypto gives here.
import * as NodeCrypto from "node:crypto";

// How Chromium encrypts a cookie's value on Linux and macOS, as its
// `os_crypt` does (Read in Chromium's `components/os_crypt/async/browser` and
// `net/extras/sqlite/sqlite_persistent_cookie_store.cc` at `4ea669dd`): AES-128-CBC
// with an IV of sixteen spaces, under a key PBKDF2-HMAC-SHA1 derives from a
// password with the salt "saltysalt". The value starts with the version of
// the key: `v10` and `v11`.
//
// - On Linux, `v10` is the fixed password "peanuts", used where no key store
//   was there (Chromium's own words: obfuscation, not protection), and `v11`
//   the password the browser keeps in the system's secret service. One
//   iteration.
// - On macOS, `v10` is the password the browser keeps in the keychain. 1003
//   iterations.
// - From version 24 of the cookies database, the decrypted value starts with
//   the SHA-256 of the cookie's domain, so a value moved to another
//   cookie does not open as its own.
//
// Windows encrypts with a key only the browser itself can open (app-bound
// encryption), and the app never tries.

/** The IV and the salt every key and value use. */
export const IV = Buffer.alloc(16, " ");
const SALT = "saltysalt";

/** The iterations of the key's derivation on each system. */
export const ITERATIONS = { linux: 1, darwin: 1003 } as const;

/** The fixed password Chromium uses on Linux where no key store was there (`v10`). */
export const LINUX_FALLBACK_PASSWORD = "peanuts";

/** The 16-byte key Chromium derives from `password`. */
export const deriveKey = (password: string | Uint8Array, iterations: number): Uint8Array =>
  NodeCrypto.pbkdf2Sync(password, SALT, iterations, 16, "sha1");

/** The keys a profile's values open with, by the version each value names. */
export interface CookieKeys {
  readonly v10: Uint8Array | null;
  readonly v11: Uint8Array | null;
}

/** The first database version whose values start with their domain's digest. */
export const DIGESTED_FROM = 24;

const decoder = new TextDecoder("utf-8", { fatal: true });

/**
 * A cookie's value from what Chromium stored: `encrypted` opened with the key
 * its version names, or `plain` when nothing is encrypted. Null when its key
 * is not given, it does not open under it, or it does not belong to `domain`.
 */
export const decryptValue = (options: {
  readonly plain: string;
  readonly encrypted: Uint8Array;
  readonly domain: string;
  readonly version: number;
  readonly keys: CookieKeys;
}): string | null => {
  const { encrypted } = options;
  if (encrypted.length === 0) return options.plain;
  const prefix = Buffer.from(encrypted.subarray(0, 3)).toString("latin1");
  const key = prefix === "v10" ? options.keys.v10 : prefix === "v11" ? options.keys.v11 : null;
  if (key === null) return null;
  let opened: Buffer;
  try {
    const decipher = NodeCrypto.createDecipheriv("aes-128-cbc", key, IV);
    opened = Buffer.concat([decipher.update(encrypted.subarray(3)), decipher.final()]);
  } catch {
    return null;
  }
  if (options.version >= DIGESTED_FROM) {
    const digest = NodeCrypto.createHash("sha256").update(options.domain).digest();
    if (opened.length < digest.length || !opened.subarray(0, digest.length).equals(digest)) {
      return null;
    }
    opened = opened.subarray(digest.length);
  }
  try {
    return decoder.decode(opened);
  } catch {
    return null;
  }
};
