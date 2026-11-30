// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- an extension's id is the SHA-256 of its key, which node:crypto hashes.
import * as NodeCrypto from "node:crypto";
import { BrowserExtensionId } from "@j3-bots/contracts";
import * as Schema from "effect/Schema";

// What J3 Bots reads of an extension's `manifest.json`: who it is, what it
// asks to reach, and the pages it shows. Any other key passes by untouched.

const Icons = Schema.Record(Schema.String, Schema.String);

/** A toolbar button's defaults, as `action` (MV3) or `browser_action` (MV2) gives them. */
const Action = Schema.Struct({
  default_popup: Schema.optionalKey(Schema.String),
  default_title: Schema.optionalKey(Schema.String),
  default_icon: Schema.optionalKey(Schema.Union([Schema.String, Icons])),
});

export const ExtensionManifest = Schema.Struct({
  manifest_version: Schema.Int,
  name: Schema.String,
  version: Schema.String,
  description: Schema.optionalKey(Schema.String),
  default_locale: Schema.optionalKey(Schema.String),
  /** The public key, base64 DER, that fixes an unpacked extension's id. */
  key: Schema.optionalKey(Schema.String),
  icons: Schema.optionalKey(Icons),
  permissions: Schema.optionalKey(Schema.Array(Schema.String)),
  host_permissions: Schema.optionalKey(Schema.Array(Schema.String)),
  content_scripts: Schema.optionalKey(
    Schema.Array(Schema.Struct({ matches: Schema.optionalKey(Schema.Array(Schema.String)) })),
  ),
  action: Schema.optionalKey(Action),
  browser_action: Schema.optionalKey(Action),
  options_page: Schema.optionalKey(Schema.String),
  options_ui: Schema.optionalKey(Schema.Struct({ page: Schema.String })),
});
export type ExtensionManifest = typeof ExtensionManifest.Type;

/** The manifest as `manifest.json` holds it, as text. */
export const ExtensionManifestJson = Schema.fromJsonString(ExtensionManifest);

/** Chromium's id of `bytes`: the first 16 bytes of their SHA-256, each hex digit as a letter from `a`. */
const idOfBytes = (bytes: Uint8Array): BrowserExtensionId =>
  BrowserExtensionId.make(
    [...NodeCrypto.createHash("sha256").update(bytes).digest().subarray(0, 16).toString("hex")]
      .map((digit) => String.fromCharCode(97 + Number.parseInt(digit, 16)))
      .join(""),
  );

/** The id Chromium gives an extension whose public key, DER `SubjectPublicKeyInfo`, is `key`. */
export const extensionIdOf = (key: Uint8Array): BrowserExtensionId => idOfBytes(key);

/**
 * The id Chromium gives the extension it loads unpacked from `folder`, an
 * absolute path, whose manifest is `manifest`: its key's, when it has one
 * (base64, or PEM), else its folder's, the path's own bytes as the system
 * spells it, UTF-16 on Windows with its drive letter upper-case (**Read** in
 * Chromium's `extensions/common/extension.cc`, `InitExtensionID`, and
 * `components/crx_file/id_util.cc`, `GenerateIdForPath`).
 */
export const unpackedExtensionIdOf = (
  folder: string,
  manifest: ExtensionManifest,
  windows: boolean,
): BrowserExtensionId => {
  if (manifest.key !== undefined)
    return idOfBytes(
      Buffer.from(manifest.key.replaceAll(/-----[^-]+-----/g, "").replaceAll(/\s/g, ""), "base64"),
    );
  if (!windows) return idOfBytes(Buffer.from(folder, "utf8"));
  const drive = /^[a-z]:/.test(folder) ? `${folder[0]?.toUpperCase()}${folder.slice(1)}` : folder;
  return idOfBytes(Buffer.from(drive, "utf16le"));
};

/** A match pattern, as `permissions` held host access in MV2: anything with a scheme, or `<all_urls>`. */
const isHostPattern = (entry: string) => entry === "<all_urls>" || entry.includes("://");

/** The APIs an extension asks for, without the sites it asks to reach. */
export const apiPermissionsOf = (manifest: ExtensionManifest): ReadonlyArray<string> =>
  (manifest.permissions ?? []).filter((entry) => !isHostPattern(entry));

/**
 * The sites an extension can read and change: what it asks for, and where
 * its content scripts run, which Chromium grants with no asking.
 */
export const hostAccessOf = (manifest: ExtensionManifest): ReadonlyArray<string> => [
  ...new Set([
    ...(manifest.permissions ?? []).filter(isHostPattern),
    ...(manifest.host_permissions ?? []),
    ...(manifest.content_scripts ?? []).flatMap((script) => script.matches ?? []),
  ]),
];

/** The page an extension shows its options in, relative to its folder, if it has one. */
export const optionsPageOf = (manifest: ExtensionManifest): string | null =>
  manifest.options_ui?.page ?? manifest.options_page ?? null;

/** Its toolbar button's defaults, whichever key the manifest gives them under. */
export const actionOf = (manifest: ExtensionManifest) =>
  manifest.action ?? manifest.browser_action ?? null;
