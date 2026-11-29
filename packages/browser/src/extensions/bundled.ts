// SPDX-License-Identifier: AGPL-3.0-or-later
import { BrowserExtensionId } from "@j3-bots/contracts";
import * as Base64 from "effect/encoding/Base64";
import * as Result from "effect/Result";

// The extensions that come with J3 Bots' browsers (decision 0129): uBlock
// Origin Lite, on in both browsers until the person turns it off. One
// version is pinned, by size and SHA-256, as the server's Chrome is. The
// Chrome Web Store serves only an extension's newest version, so a pinned
// copy cannot be fetched from it: the pin is its author's own release of the
// same version on GitHub, which holds the same files as the store's package
// but for the store's `_metadata` and `update_url` (checked for 2026.1124.1811
// against the store's package, whose signatures verified). The store's
// public key is written into its manifest as `key`, so its id is the store's.

export interface BundledExtension {
  readonly id: BrowserExtensionId;
  /** What it is called where its own name has not been read yet. */
  readonly name: string;
  readonly version: string;
  readonly archive: {
    readonly url: string;
    readonly size: number;
    readonly sha256: string;
  };
  /** Its public key, DER `SubjectPublicKeyInfo`, as the Chrome Web Store's package carries it. */
  readonly key: Uint8Array;
  /** Its licence, as its `LICENSE.txt` gives it. */
  readonly license: string;
  /** Where the release it is pinned to is, and where it is built from: its source, for its licence. */
  readonly source: { readonly release: string; readonly builtFrom: string };
}

const keyOf = (base64: string): Uint8Array => {
  const decoded = Base64.decode(base64);
  if (Result.isFailure(decoded)) throw new Error("A bundled extension's key is not base64.");
  return decoded.success;
};

/** uBlock Origin Lite: the store's id, with the GitHub release of the version the store has. */
export const UBLOCK_ORIGIN_LITE: BundledExtension = {
  id: BrowserExtensionId.make("ddkjiahejlhfcafbddmgiahcphecmpfh"),
  name: "uBlock Origin Lite",
  version: "2026.1124.1811",
  archive: {
    url: "https://github.com/uBlockOrigin/uBOL-home/releases/download/2026.1124.1811/uBOLite_2026.1124.1811.chromium.zip",
    size: 9_174_287,
    sha256: "b0472c07028ced638cc0ae7c57403dd95ad6cdfc7391a37f9fa7aaf6239dfc55",
  },
  key: keyOf(
    "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAqJE6DLdtfHXfeaGDSKdUuCvvb3pYEpH7jsuYMdExgIqmKRux2dknlJAnYkamBMcirGBfwCFjqE++TAkCs8AcrYLOGRRMt8oa7DXuFWzgtQpkwigI1+dnIuYLzERLQx/O02/p//fHdDQfxWKvySnN+VHdINOHsUD6OcoC5I7CXIBSrateRpRGpFxxR6F4nWvK3aq2j3L6A/qRg+pr0QVqL8p1TOJG+vSh234YHnsO9Dsys+VNbT0k0n8enCm/VsOCMjihgHpmftd1bSfSr8s1IwBuFdaLVQKghyDn1PvhFNBkuAXu+J/z0/o5Nio+/bIz406ECI9Qtkr9kqVboFDtzwIDAQAB",
  ),
  license: "GNU General Public License, version 3 (GPL-3.0)",
  source: {
    release: "https://github.com/uBlockOrigin/uBOL-home/tree/2026.1124.1811",
    // Its code and the build that makes its rulesets from the filter lists: `platform/mv3` and
    // `tools/make-mv3.sh`.
    builtFrom: "https://github.com/gorhill/uBlock",
  },
};

/** Every extension that comes with the browsers. */
export const BUNDLED_EXTENSIONS: ReadonlyArray<BundledExtension> = [UBLOCK_ORIGIN_LITE];
