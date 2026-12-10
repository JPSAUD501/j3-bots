// SPDX-License-Identifier: AGPL-3.0-or-later
// What both of J3 Bots' browsers share of extensions (decision 0129): what
// comes with them, and how an archive becomes the folder a browser loads.
// Apart from the package's index, so a build script reaches it without the
// driver and Playwright.
export { BUNDLED_EXTENSIONS, type BundledExtension, UBLOCK_ORIGIN_LITE } from "./bundled.ts";
export { CHROME_WEB_STORE_PUBLISHER, CrxRejected, type VerifiedCrx, verifyCrx } from "./crx.ts";
export { ExtensionInstallFailed, installExtensionArchive } from "./install.ts";
export { type LocalizedManifest, localizedManifest } from "./localize.ts";
export { cardOf, reviewOf } from "./review.ts";
export {
  anyCovers,
  anyMatches,
  globMatches,
  type MatchPattern,
  matchPattern,
  type SitePattern,
  sitePattern,
} from "./matchPattern.ts";
export {
  ALL_SITES,
  type ContentPrelude,
  manifestReaches,
  narrowestSites,
  narrowsNothing,
  placeWithSites,
  removeWithSites,
  siteHas,
  siteOfUrl,
} from "./siteAccess.ts";
export {
  decodeSiteOn,
  decodeSiteTurned,
  SiteMode,
  type SiteSwitch,
  type SiteTurn,
  type SiteTurned,
  siteSwitchOf,
  SwitchableSite,
  switchableSite,
} from "./sites.ts";
export {
  accessOf,
  actionOf,
  apiPermissionsOf,
  askedBeyond,
  compareVersions,
  DESKTOP_BROWSER_LACKS,
  type ExtensionAccess,
  ExtensionManifest,
  ExtensionManifestJson,
  extensionIdOf,
  hostAccessOf,
  lacksOf,
  optionsPageOf,
  SERVER_BROWSER_LACKS,
  unpackedExtensionIdOf,
} from "./manifest.ts";
export {
  askStore,
  downloadFromStore,
  STORE_UPDATE_SERVICE,
  type StoreAnswer,
  type StoreAsker,
  StoreFailed,
  type StoreFetched,
  StoreFetchFailed,
  fetchFromStore,
  storeExtensionOf,
  installFromStore,
  StoreWithdrawal,
} from "./store.ts";
