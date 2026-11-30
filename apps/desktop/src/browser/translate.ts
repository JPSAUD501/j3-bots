// SPDX-License-Identifier: AGPL-3.0-or-later
import { BrowserExtensionId } from "@j3-bots/contracts";
import type { DesktopExtension } from "@j3-bots/desktop-bridge/extensions";
import { STORE_ORIGIN } from "./storePageCalls.ts";

// "Translate this page", from the page's menu. Chrome's translation is
// Chrome's own, not Chromium's, so the browser has none: an extension
// translates, from its popup, where the person picks the languages and
// starts it. One of the extensions known to translate a whole page, added,
// has its popup opened, as a press of its button would; one added but not
// running leads to the extensions page, where it is turned on; with none, the
// store's page of DeepL's opens, with its install button.

/** DeepL's extension: free for a page at a time, by DeepL SE, the store's best known one. */
const DEEPL = BrowserExtensionId.make("cofdbpoegempjloogbagkncekinflcnj");

/** The extensions known to translate a whole page from their popup, the one offered first. */
const PAGE_TRANSLATORS: ReadonlyArray<BrowserExtensionId> = [
  DEEPL,
  // Immersive Translate.
  BrowserExtensionId.make("bpoadfkcbjbfhfodiogcnhhhpibjhbnh"),
];

/** A page an extension may translate: a web page, which an extension's script reaches. */
export const onTheWeb = (url: string): boolean => {
  const protocol = URL.parse(url)?.protocol;
  return protocol === "http:" || protocol === "https:";
};

/** What "Translate this page" does. */
export type TranslateWay =
  | { readonly _tag: "popup"; readonly extension: BrowserExtensionId }
  | { readonly _tag: "extensions" }
  | { readonly _tag: "store"; readonly url: string };

/** What "Translate this page" does with the extensions `added`. */
export const translateWay = (
  added: ReadonlyArray<Pick<DesktopExtension, "id" | "running">>,
): TranslateWay => {
  const known = PAGE_TRANSLATORS.flatMap((id) => added.filter((extension) => extension.id === id));
  const running = known.find((extension) => extension.running);
  if (running !== undefined) return { _tag: "popup", extension: running.id };
  if (known.length > 0) return { _tag: "extensions" };
  return { _tag: "store", url: `${STORE_ORIGIN}/detail/${DEEPL}` };
};
