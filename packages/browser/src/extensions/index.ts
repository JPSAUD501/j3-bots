// SPDX-License-Identifier: AGPL-3.0-or-later
// What both of J3 Bots' browsers share of extensions (decision 0129): what
// comes with them, and how an archive becomes the folder a browser loads.
// Apart from the package's index, so a build script reaches it without the
// driver and Playwright.
export { BUNDLED_EXTENSIONS, type BundledExtension, UBLOCK_ORIGIN_LITE } from "./bundled.ts";
export { ExtensionInstallFailed, installExtensionArchive } from "./install.ts";
export { type LocalizedManifest, localizedManifest } from "./localize.ts";
export {
  actionOf,
  apiPermissionsOf,
  ExtensionManifest,
  ExtensionManifestJson,
  extensionIdOf,
  hostAccessOf,
  optionsPageOf,
  unpackedExtensionIdOf,
} from "./manifest.ts";
