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
  /** Its source, for its licence: the files of the release it is, with their build, and its code. */
  readonly source: {
    /** The release's repository, its tag, and the commit the tag names. */
    readonly release: {
      readonly repository: string;
      readonly tag: string;
      readonly commit: string;
    };
    /** Its code, at the commit that release pins. */
    readonly code: { readonly repository: string; readonly commit: string };
  };
  /** The day J3 Bots first made the one change it makes to it, for its licence's notice. */
  readonly changedOn: string;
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
    // The release's files and their build (its `Makefile`, `.github/workflows/create_release.yml`).
    release: {
      repository: "https://github.com/uBlockOrigin/uBOL-home",
      tag: "2026.1124.1811",
      commit: "3d34aee059565540bc9d5129c14f69f6bb642b35",
    },
    // As the release's `uBlock` submodule pins it: `platform/mv3` and `tools/make-mv3.sh`, which
    // make its rulesets from the filter lists.
    code: {
      repository: "https://github.com/gorhill/uBlock",
      commit: "d717684ad6a2b635a192564d27c081c9365c9577",
    },
  },
  changedOn: "2026-11-29",
};

/** Every extension that comes with the browsers. */
export const BUNDLED_EXTENSIONS: ReadonlyArray<BundledExtension> = [UBLOCK_ORIGIN_LITE];
