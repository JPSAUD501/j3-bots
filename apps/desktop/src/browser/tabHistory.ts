// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Schema from "effect/Schema";
import type { NavigationEntry, WebContents } from "electron";
import { pageMayGo } from "./policy.ts";

// A tab's pages to go back and forward to, as Chrome keeps them for a tab it
// opens again: each page's address, its title and Chromium's state of it
// (`pageState`: where it was scrolled to, what its fields held), and the one
// shown. A tab opened again, duplicated or restored after a restart takes
// them as its first load, so Back and Forward go where they went.

/** How many pages are kept on each side of the one shown, as Chromium's `gMaxPersistNavigationCount`. */
const KEPT_EACH_SIDE = 6;

/** The longest state of a page kept: a longer one is left out, and the page opens at its top. */
const PAGE_STATE_KEPT = 64 * 1024;

const TabPage = Schema.Struct({
  url: Schema.String.check(Schema.isMaxLength(8192)),
  title: Schema.String.check(Schema.isMaxLength(1024)),
  /** Chromium's state of the page, encoded as it gives it. */
  pageState: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(PAGE_STATE_KEPT))),
});

export const TabHistory = Schema.Struct({
  pages: Schema.Array(TabPage).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(KEPT_EACH_SIDE * 2 + 1),
  ),
  /** The page shown, of `pages`. */
  index: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
}).check(
  Schema.makeFilter((history) => history.index < history.pages.length || "a page of the history"),
);
export type TabHistory = typeof TabHistory.Type;

/** A page a tab may go back to: a site's, or its blank page, which the app draws its own on. */
const mayKeep = (url: string) => url.length <= 8192 && pageMayGo(url);

/**
 * The pages `entries` hold around the one at `index`, as a tab opened again
 * takes them: at most six on each side, of the addresses a tab may show, each
 * within what is kept; `null` when the one shown is none of them.
 */
export const historyFrom = (
  entries: ReadonlyArray<NavigationEntry>,
  index: number,
): TabHistory | null => {
  const shown = entries[index];
  if (shown === undefined || !mayKeep(shown.url)) return null;
  const page = (entry: NavigationEntry) => ({
    url: entry.url,
    title: entry.title.slice(0, 1024),
    ...(entry.pageState === undefined || entry.pageState.length > PAGE_STATE_KEPT
      ? {}
      : { pageState: entry.pageState }),
  });
  const keeps = (entry: NavigationEntry) => mayKeep(entry.url);
  const before = entries.slice(0, index).filter(keeps).slice(-KEPT_EACH_SIDE);
  const after = entries
    .slice(index + 1)
    .filter(keeps)
    .slice(0, KEPT_EACH_SIDE);
  return { pages: [...before, shown, ...after].map(page), index: before.length };
};

/** `contents`' pages to go back and forward to now, or `null` for a tab on none it may keep. */
export const historyOf = (contents: WebContents): TabHistory | null =>
  contents.isDestroyed()
    ? null
    : historyFrom(
        contents.navigationHistory.getAllEntries(),
        contents.navigationHistory.getActiveIndex(),
      );

/** The page `history` shows. */
export const shownPage = (history: TabHistory) => history.pages[history.index];

/**
 * Gives `contents`, which has loaded nothing yet, the pages of `history`,
 * and starts loading the one shown, which loads in its own time. A page
 * state Chromium does not read, as one an older version wrote, leaves the
 * pages to come back without their states. Answers whether they came back.
 */
export const restoreHistory = (contents: WebContents, history: TabHistory): boolean => {
  const entries = history.pages.filter((page) => mayKeep(page.url));
  const shown = shownPage(history);
  const index = shown === undefined ? -1 : entries.indexOf(shown);
  if (index === -1) return false;
  // Electron takes the pages at once, or none, and answers once the page shown has loaded or
  // failed: that is the tab's to show, so the answer is not waited for.
  const restore = (pages: ReadonlyArray<NavigationEntry>) => {
    contents.navigationHistory.restore({ entries: [...pages], index }).catch(() => undefined);
    return contents.navigationHistory.getAllEntries().length > 0;
  };
  return restore(entries) || restore(entries.map(({ url, title }) => ({ url, title })));
};
