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
  /** What it may ask for later, with `chrome.permissions.request`. */
  optional_permissions: Schema.optionalKey(Schema.Array(Schema.String)),
  optional_host_permissions: Schema.optionalKey(Schema.Array(Schema.String)),
  content_scripts: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        matches: Schema.optionalKey(Schema.Array(Schema.String)),
        exclude_matches: Schema.optionalKey(Schema.Array(Schema.String)),
      }),
    ),
  ),
  action: Schema.optionalKey(Action),
  browser_action: Schema.optionalKey(Action),
  options_page: Schema.optionalKey(Schema.String),
  options_ui: Schema.optionalKey(Schema.Struct({ page: Schema.String })),
  /** The page its side panel shows on every tab, until it sets another (`chrome.sidePanel`). */
  side_panel: Schema.optionalKey(
    Schema.Struct({ default_path: Schema.optionalKey(Schema.String) }),
  ),
  /** Its keyboard shortcuts, by name: `_execute_action` (MV3) or `_execute_browser_action` (MV2) presses its button. */
  commands: Schema.optionalKey(
    Schema.Record(
      Schema.String,
      Schema.Struct({
        description: Schema.optionalKey(Schema.String),
        suggested_key: Schema.optionalKey(
          Schema.Union([Schema.String, Schema.Record(Schema.String, Schema.String)]),
        ),
        global: Schema.optionalKey(Schema.Boolean),
      }),
    ),
  ),
});
export type ExtensionManifest = typeof ExtensionManifest.Type;

/** The manifest as `manifest.json` holds it, as text. */
export const ExtensionManifestJson = Schema.fromJsonString(ExtensionManifest);

/**
 * The id Chromium writes for `prefix`, the first 16 bytes of the SHA-256 of
 * an extension's key: each hex digit as a letter from `a` to `p`.
 */
export const extensionIdOfPrefix = (prefix: Uint8Array): BrowserExtensionId =>
  BrowserExtensionId.make(
    [...prefix]
      .flatMap((byte) => [byte >> 4, byte & 0xf])
      .map((digit) => String.fromCharCode(97 + digit))
      .join(""),
  );

/** Chromium's id of `bytes`: that of the first 16 bytes of their SHA-256. */
const idOfBytes = (bytes: Uint8Array): BrowserExtensionId =>
  extensionIdOfPrefix(NodeCrypto.createHash("sha256").update(bytes).digest().subarray(0, 16));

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

/**
 * The APIs an extension asks for, without the sites it asks to reach. What
 * it may ask for later (`optional_permissions`) counts as asked: a press in
 * a page, a bot's click in the server's browser among them, is the gesture
 * `chrome.permissions.request` needs.
 */
export const apiPermissionsOf = (manifest: ExtensionManifest): ReadonlyArray<string> => [
  ...new Set(
    [...(manifest.permissions ?? []), ...(manifest.optional_permissions ?? [])].filter(
      (entry) => !isHostPattern(entry),
    ),
  ),
];

/**
 * The sites an extension can read and change: what it asks for, now or
 * later, and where its content scripts run, which Chromium grants with no
 * asking.
 */
export const hostAccessOf = (manifest: ExtensionManifest): ReadonlyArray<string> => [
  ...new Set([
    ...[...(manifest.permissions ?? []), ...(manifest.optional_permissions ?? [])].filter(
      isHostPattern,
    ),
    ...(manifest.host_permissions ?? []),
    ...(manifest.optional_host_permissions ?? []),
    ...(manifest.content_scripts ?? []).flatMap((script) => script.matches ?? []),
  ]),
];

/**
 * The APIs Chrome gives extensions that the server's browser, Chrome for
 * Testing, keeps from one: `userScripts` runs only once a person turns on
 * "Allow user scripts" for the extension, and no one is there to. Every
 * other API is there (**Verified** on Chrome for Testing 158.0.8127.88: an
 * extension asking for each of the APIs Electron leaves out finds them all
 * defined in its worker but this one).
 */
export const SERVER_BROWSER_LACKS: ReadonlySet<string> = new Set(["userScripts"]);

/**
 * The APIs Chromium gives extensions that neither Electron 44 nor the
 * desktop's own extensions runtime (decision 0178) implements, which an
 * extension asking for one finds undefined in the desktop's browser. That
 * Electron lacks each is **Verified**: absent in a loaded extension's worker
 * on Electron 44.10.1.
 */
export const DESKTOP_BROWSER_LACKS: ReadonlySet<string> = new Set([
  "debugger",
  "identity",
  "idle",
  "proxy",
  "userScripts",
]);

/**
 * Of the APIs `permissions` names, those the desktop's browser lacks, and of
 * them those the bots' browser on the server has, where an extension from
 * the store runs too (`onServer`; none for one that runs only on the
 * desktop).
 */
export const lacksOf = (permissions: ReadonlyArray<string>, runsOnServer: boolean) => {
  const missing = permissions.filter((each) => DESKTOP_BROWSER_LACKS.has(each)).slice(0, 200);
  return {
    missing,
    onServer: runsOnServer ? missing.filter((each) => !SERVER_BROWSER_LACKS.has(each)) : [],
  };
};

/** What the person agreed an extension may use: its APIs and the sites it may reach. */
export interface ExtensionAccess {
  readonly permissions: ReadonlyArray<string>;
  readonly hosts: ReadonlyArray<string>;
}

/** What an extension may use, as its manifest asks. */
export const accessOf = (manifest: ExtensionManifest): ExtensionAccess => ({
  permissions: apiPermissionsOf(manifest),
  hosts: hostAccessOf(manifest),
});

/**
 * What `manifest` asks for beyond `agreed`: the APIs and sites the person
 * has not agreed to, as written, so a site asked anew as another pattern
 * counts as new.
 */
export const askedBeyond = (
  manifest: ExtensionManifest,
  agreed: ExtensionAccess,
): ExtensionAccess => {
  const permissions = new Set(agreed.permissions);
  const hosts = new Set(agreed.hosts);
  const asked = accessOf(manifest);
  return {
    permissions: asked.permissions.filter((each) => !permissions.has(each)),
    hosts: asked.hosts.filter((each) => !hosts.has(each)),
  };
};

/**
 * An extension's version as Chromium reads one: one to four numbers from 0
 * to 65535, dot-separated, with no leading zeros (**Read**, `IsValidVersion`
 * in `extensions/common/manifest_handlers` and `base::Version`). `null` for
 * anything else.
 */
const versionParts = (version: string): ReadonlyArray<number> | null => {
  const parts = version.split(".");
  if (parts.length < 1 || parts.length > 4) return null;
  const numbers = parts.map((part) => (/^(0|[1-9][0-9]{0,4})$/.test(part) ? Number(part) : -1));
  return numbers.every((number) => number >= 0 && number <= 65535) ? numbers : null;
};

/**
 * How version `a` compares with `b`, number by number as Chromium compares
 * them, a missing number counting as 0 (`1.0` is `1.0.0`): below 0, 0 or
 * above 0. `null` when either is not a version.
 */
export const compareVersions = (a: string, b: string): number | null => {
  const left = versionParts(a);
  const right = versionParts(b);
  if (left === null || right === null) return null;
  for (let at = 0; at < Math.max(left.length, right.length); at++) {
    const difference = (left[at] ?? 0) - (right[at] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
};

/** The page an extension shows its options in, relative to its folder, if it has one. */
export const optionsPageOf = (manifest: ExtensionManifest): string | null =>
  manifest.options_ui?.page ?? manifest.options_page ?? null;

/** Its toolbar button's defaults, whichever key the manifest gives them under. */
export const actionOf = (manifest: ExtensionManifest) =>
  manifest.action ?? manifest.browser_action ?? null;
