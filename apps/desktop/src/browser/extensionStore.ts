// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  accessOf,
  askedBeyond,
  CHROME_WEB_STORE_PUBLISHER,
  type ExtensionManifest,
  fetchFromStore,
  type StoreAsker,
} from "@j3-bots/browser/extensions";
import { BrowserExtensionId } from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Path from "effect/Path";
import * as Schema from "effect/Schema";

// Extensions from the Chrome Web Store, for the desktop's browser (decision
// 0129): J3's own installer, not Chrome's. An extension is asked of the
// store's update service, its package downloaded, checked against the size
// and SHA-256 the service named and verified as the store's (CRX3, with the
// store's own proof), then unpacked into a folder of its own under the app's
// data, its key written into its manifest. What the person is asked about
// is read from that package, never from a page. Nothing is added before the
// person's yes; a newer version that asks for more waits for it too.

/** The store's pages: an extension's is `/detail/<name>/<id>`, or `/detail/<id>`. */
const STORE_HOSTS = new Set(["chromewebstore.google.com", "chrome.google.com"]);

/**
 * The extension `from` names: its id, or a link to its page in the Chrome
 * Web Store (the store's, or the older one under `chrome.google.com/webstore`).
 */
export const storeExtensionOf = (from: string): BrowserExtensionId | null => {
  const given = from.trim();
  const bare = Schema.decodeOption(BrowserExtensionId)(given);
  if (Option.isSome(bare)) return bare.value;
  const url = URL.parse(given);
  if (url === null || url.protocol !== "https:" || !STORE_HOSTS.has(url.hostname)) return null;
  const parts = url.pathname.split("/").filter((part) => part !== "");
  const at = parts.indexOf("detail");
  const named =
    at === -1 || (url.hostname === "chrome.google.com" && parts[0] !== "webstore")
      ? undefined
      : parts.slice(at + 1).findLast((part) => /^[a-p]{32}$/.test(part));
  return named === undefined ? null : BrowserExtensionId.make(named);
};

/** Where the extensions from the store live in the app's data, each in a folder named by its id. */
export const storeFolder = (path: Path.Path, userData: string) =>
  path.join(userData, "browser-extensions");

/** An extension fetched and unpacked, not yet the person's: in a folder of its own beside theirs. */
export interface Fetched {
  readonly id: BrowserExtensionId;
  readonly folder: string;
  readonly manifest: ExtensionManifest;
}

/**
 * What the store has of `id` past `version` (`null` for one not installed),
 * verified as the store's and unpacked into `into`. Fails with why it could
 * not be, as the extensions page says it.
 */
export const fetchInto = (
  id: BrowserExtensionId,
  input: { readonly version: string | null; readonly into: string; readonly asker: StoreAsker },
) =>
  fetchFromStore(id, { ...input, publisher: CHROME_WEB_STORE_PUBLISHER }).pipe(
    Effect.map((got) =>
      got._tag === "fetched"
        ? { _tag: "fetched" as const, fetched: { id, folder: input.into, manifest: got.manifest } }
        : got,
    ),
  );

/** What `next` can reach that `now` cannot: the APIs and sites it asks for anew. */
export const askedAnew = (now: ExtensionManifest, next: ExtensionManifest) =>
  askedBeyond(next, accessOf(now));
