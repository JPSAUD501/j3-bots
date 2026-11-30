// SPDX-License-Identifier: AGPL-3.0-or-later

// What the Chrome Web Store's page and the main process share (decision
// 0129): the store's origin, the channel its calls come by, and the calls of
// `chrome.webstorePrivate` the page makes, by Chrome's names (**Verified**
// on 2026-11-29: the page calls these as it shows an extension and as its
// install button is pressed).

export const STORE_ORIGIN = "https://chromewebstore.google.com";

export const STORE_PAGE_CHANNEL = "j3:store-page";

export const STORE_PAGE_CALLS = [
  "beginInstallWithManifest3",
  "completeInstall",
  "getExtensionStatus",
  "getFullChromeVersion",
  "getBrowserLogin",
  "getStoreLogin",
  "setStoreLogin",
  "getWebGLStatus",
  "isInIncognitoMode",
  "getReferrerChain",
  "isPendingCustodianApproval",
  "getMV2DeprecationStatus",
  "getIsLauncherEnabled",
  "enableAppLauncher",
  "install",
] as const;
export type StorePageCall = (typeof STORE_PAGE_CALLS)[number];
