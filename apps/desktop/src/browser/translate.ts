// SPDX-License-Identifier: AGPL-3.0-or-later
import { BrowserExtensionId } from "@j3-bots/contracts";
import type { DesktopExtension } from "@j3-bots/desktop-bridge/extensions";
import { isPdfViewer } from "./policy.ts";
import { STORE_ORIGIN } from "./storePageCalls.ts";

// "Translate this page", from the page's menu. Chrome's translation is
// Chrome's own, not Chromium's, so the browser has none: an extension
// translates, from its popup, where the person picks the languages and
// starts it. One of the extensions known to translate a whole page, added,
// has its button pressed, which opens its popup; one added but not running
// leads to the extensions page, where it is turned on. With none, the row is
// "Add a translator…", and opens the store's page of DeepL's, with its
// install button.

/** DeepL's extension: free for a page at a time, by DeepL SE, the store's best known one. */
const DEEPL = BrowserExtensionId.make("cofdbpoegempjloogbagkncekinflcnj");

/** The extensions known to translate a whole page from their popup, the one offered first. */
const PAGE_TRANSLATORS: ReadonlyArray<BrowserExtensionId> = [
  DEEPL,
  // Immersive Translate.
  BrowserExtensionId.make("bpoadfkcbjbfhfodiogcnhhhpibjhbnh"),
];

/**
 * Whether an extension may translate the page at `url`, whose frames are at
 * `frames`: a web page, which an extension's script reaches, but not the
 * Chrome Web Store's, which Chrome keeps every extension off, nor a PDF,
 * which Chromium's own viewer shows in a frame of its own.
 */
export const translatable = (url: string, frames: ReadonlyArray<string>): boolean => {
  const parsed = URL.parse(url);
  if (parsed === null || (parsed.protocol !== "http:" && parsed.protocol !== "https:"))
    return false;
  const onTheStore =
    parsed.hostname === "chromewebstore.google.com" ||
    (parsed.hostname === "chrome.google.com" && /^\/webstore(?:\/|$)/.test(parsed.pathname));
  return !onTheStore && !frames.some(isPdfViewer);
};

/** What the translation row does: press a translator's button, or lead to where one is turned on or added. */
export type TranslateWay =
  | { readonly _tag: "press"; readonly extension: BrowserExtensionId }
  | { readonly _tag: "extensions" }
  | { readonly _tag: "store"; readonly url: string };

/** What the translation row does with the extensions `added`. */
export const translateWay = (
  added: ReadonlyArray<Pick<DesktopExtension, "id" | "running">>,
): TranslateWay => {
  const known = PAGE_TRANSLATORS.flatMap((id) => added.filter((extension) => extension.id === id));
  const running = known.find((extension) => extension.running);
  if (running !== undefined) return { _tag: "press", extension: running.id };
  if (known.length > 0) return { _tag: "extensions" };
  return { _tag: "store", url: `${STORE_ORIGIN}/detail/${DEEPL}` };
};
