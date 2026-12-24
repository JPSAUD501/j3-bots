// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Schema from "effect/Schema";
import type { NavigationEntry, WebContents } from "electron";
import { pageMayGo } from "./policy.ts";

// A tab's pages to go back and forward to, as Chrome keeps them for a tab it
// opens again: each page's address, its title and Chromium's state of it
// (`pageState`: where it was scrolled to, what its fields held), and the one
// shown. A tab opened again, duplicated or restored after a restart takes
// them before it loads any, so Back and Forward go where they went.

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
 * The pages `entries` hold around the one at `index`, of the addresses a tab may show, at most
 * `eachSide` on each side, each with its state unless it is longer than `state`; `null` when the
 * one shown is none of them.
 */
const pagesAround = (
  entries: ReadonlyArray<NavigationEntry>,
  index: number,
  most: { readonly eachSide: number; readonly state: number },
): TabHistory | null => {
  const shown = entries[index];
  if (shown === undefined || !mayKeep(shown.url)) return null;
  const page = (entry: NavigationEntry) => ({
    url: entry.url,
    title: entry.title.slice(0, 1024),
    ...(entry.pageState === undefined || entry.pageState.length > most.state
      ? {}
      : { pageState: entry.pageState }),
  });
  const keeps = (entry: NavigationEntry) => mayKeep(entry.url);
  const before = entries.slice(0, index).filter(keeps).slice(-most.eachSide);
  const after = entries
    .slice(index + 1)
    .filter(keeps)
    .slice(0, most.eachSide);
  return { pages: [...before, shown, ...after].map(page), index: before.length };
};

/** The pages of `entries` a tab opened again takes: at most six on each side, each within what is kept. */
export const historyFrom = (entries: ReadonlyArray<NavigationEntry>, index: number) =>
  pagesAround(entries, index, { eachSide: KEPT_EACH_SIDE, state: PAGE_STATE_KEPT });

/** `contents`' pages to go back and forward to now, or `null` for a tab on none it may keep. */
export const historyOf = (contents: WebContents): TabHistory | null =>
  contents.isDestroyed()
    ? null
    : historyFrom(
        contents.navigationHistory.getAllEntries(),
        contents.navigationHistory.getActiveIndex(),
      );

/** All of `contents`' pages, whole, for a tab that sleeps: past what `TabHistory` keeps in a file. */
export const everyPageOf = (contents: WebContents): TabHistory | null =>
  pagesAround(
    contents.navigationHistory.getAllEntries(),
    contents.navigationHistory.getActiveIndex(),
    { eachSide: Number.POSITIVE_INFINITY, state: Number.POSITIVE_INFINITY },
  );

/** The page `history` shows. */
export const shownPage = (history: TabHistory) => history.pages[history.index];

/** The blank page a tab waits on for the page it goes to. */
const BLANK: NavigationEntry = { url: "about:blank", title: "" };

/** The pages a tab was given, as its page takes them. */
export interface RestoredPages {
  /** Ends once the blank page the tab waits on has loaded. */
  readonly ready: Promise<void>;
  /** Goes to the page shown. */
  readonly toShown: () => void;
  /**
   * The tab's first page came, or failed: leaves its pages as they would be
   * had it never waited on a blank one. `own`: it was the page shown.
   */
  readonly arrived: (own: boolean) => void;
  /** The tab goes to a blank page: the one it waits on is it, with none ahead. */
  readonly staysBlank: () => void;
}

/**
 * Gives `contents`, which has loaded nothing yet, the pages of `history`, on
 * a blank page of its own after the one shown. So the tab has a page to be
 * driven by at once, whatever the site does, and a load that brings nothing
 * (stopped, a download, an address with nothing to show) leaves its pages
 * where they were. One whose page shown is the blank one is there already,
 * and waits on it. A page state Chromium does not read, as one an older
 * version wrote, leaves the pages to come back without their states. Answers
 * `null` when they did not come back.
 */
export const restoreHistory = (
  contents: WebContents,
  history: TabHistory,
): RestoredPages | null => {
  const { navigationHistory } = contents;
  const kept = history.pages.filter((page) => mayKeep(page.url));
  const shown = shownPage(history);
  const index = shown === undefined ? -1 : kept.indexOf(shown);
  if (shown === undefined || index === -1) return null;
  let waits = shown.url !== BLANK.url;
  const blank = index + 1;
  // Electron takes the pages at once, or none, and answers once the one it opens on has loaded.
  const restore = (pages: ReadonlyArray<NavigationEntry>) => {
    const ready = navigationHistory
      .restore(
        waits
          ? { entries: pages.toSpliced(blank, 0, BLANK), index: blank }
          : { entries: [...pages], index },
      )
      .catch(() => undefined);
    return navigationHistory.getAllEntries().length > 0 ? ready : null;
  };
  const ready = restore(kept) ?? restore(kept.map(({ url, title }) => ({ url, title })));
  if (ready === null) return null;
  const isBlank = (at: number) =>
    at >= 0 &&
    at < navigationHistory.length() &&
    navigationHistory.getEntryAtIndex(at).url === BLANK.url;
  return {
    ready,
    toShown: () => navigationHistory.goToIndex(index),
    arrived: (own) => {
      if (!waits) return;
      waits = false;
      const active = navigationHistory.getActiveIndex();
      // Chromium's error page takes the blank page's place, beside the page that failed, at the
      // address it failed at, which a redirect may have changed.
      if (own && active === blank) navigationHistory.removeEntryAtIndex(index);
      else if (active !== blank && isBlank(blank)) navigationHistory.removeEntryAtIndex(blank);
      // A tab with as many pages as Chromium keeps lost its first as the new one came.
      else if (isBlank(active - 1)) navigationHistory.removeEntryAtIndex(active - 1);
    },
    staysBlank: () => {
      if (!waits) return;
      waits = false;
      while (navigationHistory.length() > blank + 1)
        navigationHistory.removeEntryAtIndex(blank + 1);
    },
  };
};
