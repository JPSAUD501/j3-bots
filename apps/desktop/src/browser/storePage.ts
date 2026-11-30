// SPDX-License-Identifier: AGPL-3.0-or-later
import { BrowserExtensionId } from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { ipcMain, type Session, type WebContents, type WebFrameMain } from "electron";
import type { BrowserExtensions } from "./extensions.ts";
import {
  STORE_ORIGIN,
  STORE_PAGE_CALLS,
  STORE_PAGE_CHANNEL,
  type StorePageCall,
} from "./storePageCalls.ts";

// The Chrome Web Store's install button, answered by J3's own installer
// (decision 0129). The page's `chrome.webstorePrivate` calls
// (storePage.preload.ts) come here from the main frame of a shared tab on
// the store, and only from there. Pressing the button fetches the extension
// from the store and verifies it, and the person is asked about it, as
// anywhere else: what the page passes along of the extension is never read.
// This is Google's private interface, which Chrome alone is meant to answer:
// should Google change it, the button stops working, and the extensions
// page's "Add from the Chrome Web Store" still adds one by its link or id.

const Call = Schema.Literals(STORE_PAGE_CALLS);
const decodeCall = Schema.decodeUnknownOption(Call);
const decodeId = Schema.decodeUnknownOption(BrowserExtensionId);
const decodeDetails = Schema.decodeUnknownOption(Schema.Struct({ id: BrowserExtensionId }));

/** Chrome's answers to an install the page began, by J3's outcome. */
const RESULTS = {
  added: "success",
  declined: "user_cancelled",
  installed: "already_installed",
  unknown: "invalid_id",
  notStore: "invalid_id",
  withdrawn: "blacklisted",
  unreachable: "unknown_error",
  package: "manifest_error",
} as const;

/** Chrome's install status, by what the extensions say of one. */
const STATUSES = {
  enabled: "enabled",
  disabled: "disabled",
  withdrawn: "blacklisted",
  absent: "installable",
} as const;

/** The store's page is a shared tab's main frame on the store, as the extensions know their tabs. */
const fromStorePage = (
  sender: WebContents,
  frame: WebFrameMain | null,
  extensions: BrowserExtensions,
) =>
  extensions.tabId(sender) !== null &&
  frame !== null &&
  frame.parent === null &&
  URL.parse(frame.url)?.origin === STORE_ORIGIN;

const answer = (
  call: StorePageCall,
  args: ReadonlyArray<unknown>,
  extensions: BrowserExtensions,
): Promise<unknown> | unknown => {
  switch (call) {
    case "beginInstallWithManifest3": {
      const details = decodeDetails(args[0]);
      if (Option.isNone(details)) return RESULTS.unknown;
      return extensions.addFromStorePage(details.value.id).then((outcome) => RESULTS[outcome]);
    }
    case "completeInstall": {
      // The install is done once the person said yes, as the button's first call answered.
      const id = decodeId(args[0]);
      return Option.isSome(id) && extensions.storeStatus(id.value) !== "absent"
        ? RESULTS.added
        : RESULTS.unreachable;
    }
    case "getExtensionStatus": {
      const id = decodeId(args[0]);
      return STATUSES[Option.isSome(id) ? extensions.storeStatus(id.value) : "absent"];
    }
    case "getFullChromeVersion":
      // The Chromium this browser is: it names no Chrome it is not.
      return { version_number: process.versions.chrome };
    case "getBrowserLogin":
      // No Google account is signed in to this browser.
      return { login: "" };
    case "getStoreLogin":
    case "getReferrerChain":
      return "";
    case "setStoreLogin":
      return true;
    case "getWebGLStatus":
      return "webgl_allowed";
    case "isInIncognitoMode":
      // Only the shared tabs have this page's calls; a private tab has none.
      return false;
    case "isPendingCustodianApproval":
    case "getIsLauncherEnabled":
      return false;
    case "getMV2DeprecationStatus":
      return "inactive";
    case "enableAppLauncher":
      return undefined;
    case "install":
      // Chrome's apps, which this browser does not run.
      return "unsupported_extension_type";
  }
};

/** Answers the store's page in the shared tabs, as long as the scope lives. */
export const serveStorePage = Effect.fn("DesktopBrowser.storePage")(function* (options: {
  readonly shared: Session;
  readonly preload: string;
  readonly extensions: BrowserExtensions;
}) {
  const id = options.shared.registerPreloadScript({
    type: "frame",
    id: "j3-store-page",
    filePath: options.preload,
  });
  ipcMain.handle(STORE_PAGE_CHANNEL, (event, name: unknown, args: unknown) => {
    if (!fromStorePage(event.sender, event.senderFrame, options.extensions)) return undefined;
    const call = decodeCall(name);
    if (Option.isNone(call) || !Array.isArray(args)) return undefined;
    return answer(call.value, args, options.extensions);
  });
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      ipcMain.removeHandler(STORE_PAGE_CHANNEL);
      options.shared.unregisterPreloadScript(id);
    }),
  );
});
