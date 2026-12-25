// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserTabIcon, BrowserTabRef } from "@j3-bots/contracts";
import {
  bookmarkHolds,
  type BrowserSuggestion,
  type BrowserVisitor,
  keywordIn,
  type SearchEngine,
} from "@j3-bots/desktop-bridge";
import { addressTyped, searchFor, typesScheme } from "./address.ts";
import { type History, siteOfVisit } from "./history.ts";

// What the address bar suggests as the person types, as Chrome's omnibox
// does: each row scored as Chromium scores its kind, the best one first,
// which Enter takes and which may complete what was typed in the field; then
// the searches, then the pages, eight at most.

/** The most rows the list shows, as Chrome's on a computer (Read, Chromium at 01f45cc8). */
export const MAX_SUGGESTIONS = 8;

// How Chromium scores each kind of row (Read, Chromium at 01f45cc8). A row
// scored higher comes before one scored lower.
/** The words typed while searching with an engine by its shortcut. */
const SEARCH_WITH_KEYWORD = 1500;
/** An engine's shortcut and words, the search for them with it. */
const KEYWORD_SEARCH = 1450;
/** The page visited that completes what was typed, in the field. */
const COMPLETION = 1413;
/** What was typed, searched for, when it is no address. */
const SEARCH_TYPED = 1300;
/** The address typed. */
const ADDRESS_TYPED = 1203;
/** What was typed, searched for, when it is an address. */
const SEARCH_ADDRESS = 850;
/** The searches the engine suggests, the best scored most: this, and one more for each after it. */
const SUGGESTED_SEARCH = 600;
// The rest are this app's, within the bands Chromium gives its bookmarks (900 to 1199) and
// the pages of its history that complete nothing (from 900).
/** An open tab that holds what was typed, the first of them scored most. */
const OPEN_TAB = 1150;
/** A bookmark whose address starts with what was typed. */
const BOOKMARK_ADDRESS = 1100;
/** A bookmark whose title starts with what was typed, or has a word that does. */
const BOOKMARK_TITLE = 1050;
/** A page visited whose address starts with what was typed. */
const VISITED_ADDRESS = 1000;
/** A bookmark that holds what was typed elsewhere. */
const BOOKMARK = 950;
/** A page visited that holds what was typed elsewhere. */
const VISITED = 900;

const TABS_SUGGESTED = 3;
const VISITS_SUGGESTED = 5;
const SITES_SUGGESTED = 8;

/** The icon of a page's site, as the browser keeps it: null for a site it has none of. */
type IconOf = (url: string) => BrowserTabIcon | null;

/** An open tab the list may offer to go to. */
interface OpenTab {
  readonly ref: BrowserTabRef;
  readonly url: string;
  readonly title: string;
  readonly icon: BrowserTabIcon | null;
}

/** A bookmark of the person's, as the window sends it. */
interface BookmarkTyped {
  readonly url: string;
  readonly title: string;
}

/** What the list is made from, besides what was typed. */
export interface SuggestFrom {
  readonly tabs: ReadonlyArray<OpenTab>;
  readonly history: History;
  /** The person's bookmarks that hold what was typed, in the order of their library. */
  readonly bookmarks: ReadonlyArray<BookmarkTyped>;
  readonly iconOf: IconOf;
  readonly search: {
    readonly engines: ReadonlyArray<SearchEngine>;
    /** The default, which what was typed is searched with. */
    readonly engine: SearchEngine;
    /** The engine the person searches with by its shortcut, after Tab or a space. */
    readonly keyword: SearchEngine | null;
  };
  /**
   * What the engine searched with suggests for what was typed, its best
   * first: `search.keyword`, or else the default. None when it was not asked.
   */
  readonly searches: ReadonlyArray<string>;
}

/**
 * A page as the address bar weighs it: its latest visit, how many the person
 * made, and who went there.
 */
interface Visited {
  readonly url: string;
  readonly title: string;
  readonly at: number;
  readonly byPerson: number;
  readonly by: BrowserVisitor;
}

/** Each page of `history`, the one visited last first. */
const visitedPages = (history: History): ReadonlyArray<Visited> => {
  const titles = new Map(history.pages.map((page) => [page.url, page.title]));
  const pages = new Map<string, { at: number; byPerson: number; by: BrowserVisitor }>();
  for (const visit of history.visits) {
    const mine = visit.by._tag === "person" ? 1 : 0;
    const counted = visit.reload === true ? 0 : mine;
    const page = pages.get(visit.url);
    if (page === undefined) pages.set(visit.url, { at: visit.at, byPerson: counted, by: visit.by });
    else {
      page.byPerson += counted;
      // The person's own visit names the page as theirs, however many a bot made since.
      if (mine === 1) page.by = visit.by;
    }
  }
  return [...pages].map(([url, page]) => ({ url, title: titles.get(url) ?? "", ...page }));
};

/** An address as it is matched against what is typed: no scheme, no `www.`. */
const bare = (url: string) =>
  url
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .toLowerCase();

/** How well `typed` matches a page: 2 when its address starts so, 1 when it holds it anywhere. */
const matchOf = (typed: string, page: { readonly url: string; readonly title: string }) => {
  const address = bare(page.url);
  if (address.startsWith(typed)) return 2;
  return address.includes(typed) || page.title.toLowerCase().includes(typed) ? 1 : 0;
};

/** An address past its scheme: its host in lower case, which names it in any case, the rest as it is. */
const afterScheme = (text: string) => {
  const rest = text.replace(/^https?:\/\//i, "");
  const end = rest.search(/[/?#]/);
  return end === -1 ? rest.toLowerCase() : `${rest.slice(0, end).toLowerCase()}${rest.slice(end)}`;
};

/**
 * Whether `url` completes `typed`, as Chromium's address bar completes it
 * inline: past its scheme, and past its `www.` unless that was typed, the
 * address starts with what was typed. A scheme typed must be the address's own.
 */
const completes = (typed: string, url: string): boolean => {
  const scheme = /^(https?):\/\//i.exec(typed)?.[1];
  if (scheme !== undefined && URL.parse(url)?.protocol !== `${scheme.toLowerCase()}:`) return false;
  const start = afterScheme(typed);
  const page = afterScheme(url);
  return start !== "" && (page.startsWith(start) || page.replace(/^www\./, "").startsWith(start));
};

/** Whether `typed` names no more than a host: it completes to a site, not to a page of it. */
const hostOnly = (typed: string) => !/[/?#]/.test(afterScheme(typed));

/** A row the list may show, and how it is scored. */
interface Scored {
  readonly score: number;
  readonly row: BrowserSuggestion;
}

/** How a row is told from another that goes to the same place, which the list shows once. */
const placeOf = (row: BrowserSuggestion) =>
  row._tag === "tab" ? `tab ${row.url}` : row._tag === "search" ? `search ${row.url}` : row.url;

/** Of two rows for one page, the one the list shows: the person's bookmark, then a visit. */
const shownFirst: Readonly<Record<BrowserSuggestion["_tag"], number>> = {
  bookmark: 3,
  visited: 2,
  go: 1,
  tab: 0,
  search: 0,
};

/**
 * The rows of `scored` the list shows, as Chrome's: each place once, by the
 * row that shows it best and scored as the best of them; the eight scored
 * most; the best first, then the searches, then the rest, each scored most
 * first. Of rows scored alike, the one given first comes first.
 */
const ranked = (scored: ReadonlyArray<Scored>): ReadonlyArray<BrowserSuggestion> => {
  const places = new Map<string, Scored>();
  for (const each of scored) {
    const place = placeOf(each.row);
    const had = places.get(place);
    if (had === undefined) places.set(place, each);
    else
      places.set(place, {
        score: Math.max(had.score, each.score),
        row: shownFirst[each.row._tag] > shownFirst[had.row._tag] ? each.row : had.row,
      });
  }
  const best = [...places.values()]
    .toSorted((a, b) => b.score - a.score)
    .slice(0, MAX_SUGGESTIONS)
    .map((each) => each.row);
  const [first, ...rest] = best;
  if (first === undefined) return [];
  return [
    first,
    ...rest.filter((row) => row._tag === "search"),
    ...rest.filter((row) => row._tag !== "search"),
  ];
};

/**
 * What the address bar suggests for `text`, the one Enter takes first, as
 * Chrome's does. While the person searches with an engine by its shortcut,
 * only searches with it: for `text`, then those the engine suggests. With
 * nothing typed, the sites visited most, for a new tab. Else, scored as
 * Chromium scores them: an engine's shortcut and words, the search for them
 * with it; the page visited at the address typed, or when `complete` allows
 * one, the page the person visited that completes it, the one they visited
 * most, then last, or for a host typed alone that page's site, or else a
 * bookmark that completes it; what was typed, as an address to go to, and
 * searched for with the default engine; the open tabs that hold it ("go to
 * the tab"); the bookmarks and the pages visited that hold it, which never
 * come first; and the searches the engine suggests. A page only bots went to
 * completes nothing.
 */
export const suggestionsFor = (
  text: string,
  complete: boolean,
  from: SuggestFrom,
): ReadonlyArray<BrowserSuggestion> => {
  const { search, iconOf } = from;
  const shown = text.trim();
  const typed = shown.toLowerCase();
  const searchWith = (engine: SearchEngine, words: string): BrowserSuggestion => ({
    _tag: "search",
    text: words,
    engine: engine.id,
    url: searchFor(engine.url, words),
  });
  /** The searches the engine asked suggests, but for what was typed, already a row. */
  const suggested = (engine: SearchEngine): ReadonlyArray<Scored> => {
    const offered = from.searches.filter((words) => words.trim().toLowerCase() !== typed);
    return offered.map((words, at) => ({
      score: SUGGESTED_SEARCH + offered.length - at - 1,
      row: searchWith(engine, words.trim()),
    }));
  };
  if (search.keyword !== null) {
    return typed === ""
      ? []
      : ranked([
          { score: SEARCH_WITH_KEYWORD, row: searchWith(search.keyword, shown) },
          ...suggested(search.keyword),
        ]);
  }
  if (typed === "") return mostVisited(from.history, iconOf);
  const scored: Array<Scored> = [];
  // An engine's shortcut and words: Chromium ranks that search above every other row.
  const named = keywordIn(search.engines, shown);
  if (named !== null && named.query !== null && named.query.trim() !== "") {
    scored.push({ score: KEYWORD_SEARCH, row: searchWith(named.engine, named.query.trim()) });
  }
  const pages = visitedPages(from.history);
  const bookmarks = from.bookmarks.filter((bookmark) => bookmarkHolds(shown, bookmark));
  const bookmarkRow = (bookmark: BookmarkTyped): BrowserSuggestion => ({
    _tag: "bookmark",
    url: bookmark.url,
    title: bookmark.title,
    icon: iconOf(bookmark.url),
  });
  const address = addressMeant(shown, [...pages, ...bookmarks]);
  const first = firstFor(shown, complete, address, pages, bookmarks, iconOf);
  if (first !== null) scored.push({ score: COMPLETION, row: first });
  if (address === null) scored.push({ score: SEARCH_TYPED, row: searchWith(search.engine, shown) });
  else {
    // Where neither they nor a page known says how to connect, the browser is to find out.
    const eitherWay = !typesScheme(shown) && address.startsWith("http:");
    scored.push({
      score: ADDRESS_TYPED,
      row: { _tag: "go", url: address, ...(eitherWay ? { typed: shown } : {}) },
    });
    scored.push({ score: SEARCH_ADDRESS, row: searchWith(search.engine, shown) });
  }
  const open = from.tabs
    .filter((tab) => tab.url !== "" && matchOf(typed, tab) > 0)
    .toSorted((a, b) => matchOf(typed, b) - matchOf(typed, a))
    .slice(0, TABS_SUGGESTED);
  open.forEach((tab, at) =>
    scored.push({
      score: OPEN_TAB - at,
      row: { _tag: "tab", tab: tab.ref, url: tab.url, title: tab.title, icon: tab.icon },
    }),
  );
  // A page open in a tab is offered as that tab, unless it is the one Enter goes to.
  const openUrls = new Set(open.map((tab) => tab.url));
  for (const bookmark of bookmarks) {
    if (openUrls.has(bookmark.url)) continue;
    const title = bookmark.title.toLowerCase();
    scored.push({
      score: completes(shown, bookmark.url)
        ? BOOKMARK_ADDRESS
        : title.startsWith(typed) || title.includes(` ${typed}`)
          ? BOOKMARK_TITLE
          : BOOKMARK,
      row: bookmarkRow(bookmark),
    });
  }
  pages
    .filter((page) => !openUrls.has(page.url) && matchOf(typed, page) > 0)
    .toSorted((a, b) => matchOf(typed, b) - matchOf(typed, a) || b.at - a.at)
    .slice(0, VISITS_SUGGESTED)
    .forEach((page) =>
      scored.push({
        score: matchOf(typed, page) === 2 ? VISITED_ADDRESS : VISITED,
        row: visitedOf(page, iconOf),
      }),
    );
  scored.push(...suggested(search.engine));
  return ranked(scored);
};

/**
 * The address typed in `typed`, if it is one: with no scheme, the secure one where one of `known`
 * is there, else a plain one, which is asked for securely first.
 */
const addressMeant = (typed: string, known: ReadonlyArray<{ readonly url: string }>) => {
  const address = addressTyped(typed);
  if (address === null || typesScheme(typed)) return address;
  const secure = address.replace(/^http:/, "https:");
  return known.some(({ url }) => url === secure) ? secure : address;
};

/**
 * The page Enter goes to for `typed`, if one stands for it: the page visited
 * at the address typed; else, when `complete` allows one, the page visited
 * that completes it, or the site of one for a host typed alone; else the
 * first bookmark that completes it.
 */
const firstFor = (
  typed: string,
  complete: boolean,
  address: string | null,
  pages: ReadonlyArray<Visited>,
  bookmarks: ReadonlyArray<BookmarkTyped>,
  iconOf: IconOf,
): BrowserSuggestion | null => {
  const byUrl = new Map(pages.map((page) => [page.url, page]));
  const at = (url: string): BrowserSuggestion => {
    const page = byUrl.get(url);
    return page === undefined ? { _tag: "go", url } : visitedOf(page, iconOf);
  };
  // What was typed is a page visited: it is where the person means to go.
  if (address !== null && byUrl.has(address)) return at(address);
  if (!complete) return null;
  const best = pages
    .filter((page) => page.byPerson > 0 && completes(typed, page.url))
    .toSorted((a, b) => b.byPerson - a.byPerson || b.at - a.at)[0];
  if (best !== undefined) {
    // A host typed alone completes to the site, as Chromium promotes its root over a page of it.
    const site = siteOfVisit(best.url);
    return at(hostOnly(typed) && site !== null ? `${site}/` : best.url);
  }
  // A page the person kept completes it too, though they never went there on this computer.
  const kept = bookmarks.find((bookmark) => completes(typed, bookmark.url));
  return kept === undefined
    ? null
    : { _tag: "bookmark", url: kept.url, title: kept.title, icon: iconOf(kept.url) };
};

const visitedOf = (page: Visited, iconOf: IconOf): BrowserSuggestion => ({
  _tag: "visited",
  url: page.url,
  title: page.title,
  icon: iconOf(page.url),
  by: page.by,
  at: page.at,
});

/** The sites visited most, each by its page visited last, the most visited first. */
const mostVisited = (history: History, iconOf: IconOf): ReadonlyArray<BrowserSuggestion> => {
  const pages = new Map(visitedPages(history).map((page) => [page.url, page]));
  const sites = new Map<string, { readonly latest: Visited; count: number }>();
  for (const visit of history.visits) {
    const origin = siteOfVisit(visit.url);
    const page = pages.get(visit.url);
    if (origin === null || page === undefined) continue;
    const site = sites.get(origin);
    const counted = visit.reload === true ? 0 : 1;
    if (site === undefined) sites.set(origin, { latest: page, count: counted });
    else site.count += counted;
  }
  return [...sites.values()]
    .toSorted((a, b) => b.count - a.count || b.latest.at - a.latest.at)
    .slice(0, SITES_SUGGESTED)
    .map(({ latest }) => visitedOf(latest, iconOf));
};
