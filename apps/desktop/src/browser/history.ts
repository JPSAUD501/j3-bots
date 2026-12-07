// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type BrowserSuggestion,
  type BrowserVisit,
  BrowserVisitor,
  keywordIn,
  type SearchEngine,
} from "@j3-bots/desktop-bridge";
import type { BrowserTabIcon, BrowserTabRef } from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { addressTyped, searchFor } from "./address.ts";

// Where the browser's shared tabs went, the person's and the bots' alike, for
// the address bar's suggestions and the history page. A private tab's pages
// are never kept. As in Chromium, a page has one row, with the title it had
// last, and each visit to it is kept apart, with who made it: a bot's visit
// never stands for the person's. A reload is listed at its time but, as in
// Chromium, adds nothing to how often the page was visited.

const Url = Schema.String.check(Schema.isMaxLength(8192));
const Title = Schema.String.check(Schema.isMaxLength(1024));

/** A page a shared tab went to: its address, and the title it had last. */
const Page = Schema.Struct({ url: Url, title: Title });
type Page = typeof Page.Type;

/** One visit to a page. */
const Visit = Schema.Struct({
  url: Url,
  /** In milliseconds since the epoch. */
  at: Schema.Int,
  by: BrowserVisitor,
  /** The page loaded again: it counts for no visit, as Chromium's `PAGE_TRANSITION_RELOAD`. */
  reload: Schema.optionalKey(Schema.Literal(true)),
});
export type Visit = typeof Visit.Type;

/** The history as it is kept on disk: a row for each page, and its visits, the latest first. */
export const History = Schema.Struct({ pages: Schema.Array(Page), visits: Schema.Array(Visit) });
export type History = typeof History.Type;

/** The history as 0.16 kept it: the latest visit to each address, and whether a bot made it. */
const HistoryOf016 = Schema.Struct({
  visits: Schema.Array(
    Schema.Struct({ url: Url, title: Title, at: Schema.Int, byBot: Schema.Boolean }),
  ),
});
const decodeHistoryOf016 = Schema.decodeUnknownOption(Schema.fromJsonString(HistoryOf016));

/** Where the history is kept, in the app's data folder. */
export const HISTORY_FILE = "browser-visits.json";
/** Where 0.16 kept it, in its own shape: read once, never written, so 0.16 still finds it whole. */
export const HISTORY_FILE_OF_016 = "browser-history.json";

export const EMPTY_HISTORY: History = { pages: [], visits: [] };

/**
 * The history to start from when `file` has none yet: the one 0.16 kept in
 * `fileOf016`, a bot's visit there unnamed, or none. Once `file` exists, as
 * soon as the history is written, the old file is never read again; it is
 * never written or removed, so going back to 0.16 finds its history as it
 * left it. Null when `file` exists: what is kept is read from it.
 */
export const historyToStart = Effect.fn("BrowserHistory.toStart")(function* (
  file: string,
  fileOf016: string,
) {
  const fs = yield* FileSystem.FileSystem;
  if (yield* fs.exists(file).pipe(Effect.orElseSucceed(() => true))) return null;
  const text = yield* fs.readFileString(fileOf016).pipe(Effect.option);
  return Option.match(Option.flatMap(text, decodeHistoryOf016), {
    onNone: () => EMPTY_HISTORY,
    onSome: ({ visits }) =>
      kept(
        visits.map(({ url, title }) => ({ url, title })),
        visits.map(({ url, at, byBot }) => ({
          url,
          at,
          by: byBot ? { _tag: "bot", bot: null } : { _tag: "person" },
        })),
      ),
  });
});

/** How many pages the person's visits keep, and as many the bots'. */
export const HISTORY_SIZE = 2_000;
/** How many visits the person's keep, to those pages, and as many the bots'. */
const VISITS_KEPT = 10_000;

const TABS_SUGGESTED = 3;
const VISITS_SUGGESTED = 5;
const SITES_SUGGESTED = 8;

const PERSON: BrowserVisitor = { _tag: "person" };

/** A visit from another browser, the person's own. */
export interface ImportedVisit {
  readonly url: string;
  readonly title: string;
  readonly at: number;
}

/** Of `latest`, the latest visits first, the `VISITS_KEPT` latest, to the `HISTORY_SIZE` pages visited last. */
const latestOf = (latest: ReadonlyArray<Visit>): ReadonlyArray<Visit> => {
  const visits = latest.slice(0, VISITS_KEPT);
  const urls = new Set<string>();
  for (const visit of visits) {
    if (urls.size === HISTORY_SIZE) break;
    urls.add(visit.url);
  }
  return visits.filter((visit) => urls.has(visit.url));
};

/**
 * `pages` and `visits` as the history keeps them, the latest visits first.
 * The person's visits and the bots' keep apart what `latestOf` keeps, so
 * however much a bot browses, none of the person's visits goes for it; a
 * page keeps its row while either has a visit to it.
 */
const kept = (pages: ReadonlyArray<Page>, visits: ReadonlyArray<Visit>): History => {
  const latest = visits.toSorted((a, b) => b.at - a.at);
  const left = [
    ...latestOf(latest.filter((visit) => visit.by._tag === "person")),
    ...latestOf(latest.filter((visit) => visit.by._tag === "bot")),
  ].toSorted((a, b) => b.at - a.at);
  const urls = new Set(left.map((visit) => visit.url));
  return { pages: pages.filter((page) => urls.has(page.url)), visits: left };
};

/**
 * `history` with `visit` kept, and its page titled as it was then, if it had
 * a title yet. A `reload` is kept as one, to count for no visit, while the
 * history has a visit to the page by the same visitor to count; Chromium
 * counts one for a page it has no row of.
 */
export const withVisit = (history: History, visit: BrowserVisit, reload: boolean): History => {
  const page = history.pages.find((kept) => kept.url === visit.url);
  const visitor = visitorKey(visit.by);
  const counted =
    !reload ||
    !history.visits.some((kept) => kept.url === visit.url && visitorKey(kept.by) === visitor);
  return kept(
    [
      { url: visit.url, title: visit.title === "" ? (page?.title ?? "") : visit.title },
      ...history.pages.filter((kept) => kept !== page),
    ],
    [
      { url: visit.url, at: visit.at, by: visit.by, ...(counted ? {} : { reload: true }) },
      ...history.visits,
    ],
  );
};

/** `history` with `url`'s page titled `title`: the same history for a page it has no row of. */
export const withTitle = (history: History, url: string, title: string): History =>
  history.pages.some((page) => page.url === url && page.title !== title)
    ? {
        ...history,
        pages: history.pages.map((page) => (page.url === url ? { url, title } : page)),
      }
    : history;

/** `history` without the visits `forgotten` names, nor the pages left with none. */
export const withoutVisits = (history: History, forgotten: (visit: Visit) => boolean): History =>
  kept(
    history.pages,
    history.visits.filter((visit) => !forgotten(visit)),
  );

/**
 * `history` with `imported` brought in from another browser, as the
 * person's visits: one it holds already is not kept twice. A page it has a
 * row of keeps its title. Also how many of the pages imported the history
 * did not have and keeps.
 */
export const withImported = (
  history: History,
  imported: ReadonlyArray<ImportedVisit>,
): { readonly history: History; readonly added: number } => {
  const had = new Set(history.pages.map((page) => page.url));
  const seen = new Set(history.visits.map((visit) => `${visit.at} ${visit.url}`));
  const titles = new Map<string, { readonly title: string; readonly at: number }>();
  const visits: Array<Visit> = [];
  for (const visit of imported) {
    const key = `${visit.at} ${visit.url}`;
    if (seen.has(key)) continue;
    seen.add(key);
    visits.push({ url: visit.url, at: visit.at, by: PERSON });
    const titled = titles.get(visit.url);
    if (!had.has(visit.url) && (titled === undefined || visit.at > titled.at))
      titles.set(visit.url, { title: visit.title, at: visit.at });
  }
  const merged = kept(
    [...history.pages, ...[...titles].map(([url, { title }]) => ({ url, title }))],
    [...history.visits, ...visits],
  );
  return {
    history: merged,
    added: merged.pages.filter((page) => titles.has(page.url)).length,
  };
};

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

/** The icon of a page's site, as the browser keeps it: null for a site it has none of. */
type IconOf = (url: string) => BrowserTabIcon | null;

/**
 * What the address bar suggests for `text`, the one Enter takes first, as
 * Chromium's does. While the person searches with an engine by its shortcut
 * (`search.keyword`), only the search for `text` with it. Else, for an
 * engine's shortcut followed by words, the search for those words with it;
 * then a page visited at the address typed; else, when
 * `complete` allows one, the page the person visited that completes it,
 * the one they visited most, then last, or for a host typed alone that
 * page's site; else what was typed, to go to as an address or to search
 * for with the default engine (`search.engine`). Then what was typed, when a
 * page came first; then the open tabs that
 * hold it ("go to the tab"), then the pages visited that hold it, which
 * never come first. A page only bots went to completes nothing. With
 * nothing typed, the sites visited most, for a new tab.
 */
export const suggestionsFor = (
  text: string,
  complete: boolean,
  tabs: ReadonlyArray<{
    readonly ref: BrowserTabRef;
    readonly url: string;
    readonly title: string;
    readonly icon: BrowserTabIcon | null;
  }>,
  history: History,
  iconOf: IconOf,
  search: {
    readonly engines: ReadonlyArray<SearchEngine>;
    readonly engine: SearchEngine;
    readonly keyword: SearchEngine | null;
  },
): ReadonlyArray<BrowserSuggestion> => {
  const shown = text.trim();
  const typed = shown.toLowerCase();
  const searchWith = (engine: SearchEngine, words: string): BrowserSuggestion => ({
    _tag: "search",
    text: words,
    engine: engine.id,
    url: searchFor(engine.url, words),
  });
  if (search.keyword !== null) return typed === "" ? [] : [searchWith(search.keyword, shown)];
  if (typed === "") return mostVisited(history, iconOf);
  // An engine's shortcut and words: Chromium ranks that search above every other row.
  const named = keywordIn(search.engines, shown);
  const byKeyword =
    named === null || named.query === null || named.query.trim() === ""
      ? []
      : [searchWith(named.engine, named.query.trim())];
  const pages = visitedPages(history);
  const address = addressTyped(shown);
  const first = firstFor(shown, complete, address, pages, iconOf);
  const firstUrl = first?.url ?? null;
  const asTyped: ReadonlyArray<BrowserSuggestion> =
    address === null
      ? [searchWith(search.engine, shown)]
      : address === firstUrl
        ? []
        : [{ _tag: "go", url: address }];
  const open = tabs
    .filter((tab) => tab.url !== "" && matchOf(typed, tab) > 0)
    .toSorted((a, b) => matchOf(typed, b) - matchOf(typed, a))
    .slice(0, TABS_SUGGESTED);
  const openUrls = new Set(open.map((tab) => tab.url));
  const visited = pages
    .filter(
      (page) =>
        page.url !== firstUrl &&
        page.url !== address &&
        !openUrls.has(page.url) &&
        matchOf(typed, page) > 0,
    )
    .toSorted((a, b) => matchOf(typed, b) - matchOf(typed, a) || b.at - a.at)
    .slice(0, VISITS_SUGGESTED);
  return [
    ...byKeyword,
    ...(first === null ? [] : [first.suggestion]),
    ...asTyped,
    ...open.map((tab) => ({
      _tag: "tab" as const,
      tab: tab.ref,
      url: tab.url,
      title: tab.title,
      icon: tab.icon,
    })),
    ...visited.map((page) => visitedOf(page, iconOf)),
  ];
};

/** The page visited Enter goes to for `typed`, if one stands for it, and its address. */
const firstFor = (
  typed: string,
  complete: boolean,
  address: string | null,
  pages: ReadonlyArray<Visited>,
  iconOf: IconOf,
): { readonly url: string; readonly suggestion: BrowserSuggestion } | null => {
  const byUrl = new Map(pages.map((page) => [page.url, page]));
  const at = (url: string): { readonly url: string; readonly suggestion: BrowserSuggestion } => {
    const page = byUrl.get(url);
    return { url, suggestion: page === undefined ? { _tag: "go", url } : visitedOf(page, iconOf) };
  };
  // What was typed is a page visited: it is where the person means to go.
  if (address !== null && byUrl.has(address)) return at(address);
  if (!complete) return null;
  const best = pages
    .filter((page) => page.byPerson > 0 && completes(typed, page.url))
    .toSorted((a, b) => b.byPerson - a.byPerson || b.at - a.at)[0];
  if (best === undefined) return null;
  // A host typed alone completes to the site, as Chromium promotes its root over a page of it.
  const site = siteOfVisit(best.url);
  return at(hostOnly(typed) && site !== null ? `${site}/` : best.url);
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

/** How many visits the history page reads at a time. */
export const HISTORY_PAGE = 200;

/** Who made a visit, as the history page tells one visitor from another. */
const visitorKey = (by: BrowserVisitor) =>
  by._tag === "person" ? "person" : `bot ${by.bot?.id ?? ""}`;

/**
 * The visits the history page shows: those whose page's title or address
 * holds every word of `text`, the latest first, from before `before` when it
 * is given, `HISTORY_PAGE` at most, and whether there are more. As in
 * Chromium, a page shows once a day of the system's calendar for each who
 * went there: their latest visit that day.
 */
export const historyPage = (
  history: History,
  text: string,
  before: number | undefined,
): { readonly visits: ReadonlyArray<BrowserVisit>; readonly more: boolean } => {
  const words = text
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word !== "");
  const titles = new Map(history.pages.map((page) => [page.url, page.title]));
  const zone = DateTime.zoneMakeLocal();
  // The visits come the latest first, so the day changes only now and then.
  let day = { start: Number.POSITIVE_INFINITY, end: Number.NEGATIVE_INFINITY };
  const shown = new Set<string>();
  const found: Array<BrowserVisit> = [];
  for (const visit of history.visits) {
    if (found.length > HISTORY_PAGE) break;
    const title = titles.get(visit.url) ?? "";
    if (!words.every((word) => `${title} ${visit.url}`.toLowerCase().includes(word))) continue;
    if (visit.at < day.start || visit.at >= day.end) {
      const start = DateTime.startOf(DateTime.makeZonedUnsafe(visit.at, { timeZone: zone }), "day");
      day = {
        start: DateTime.toEpochMillis(start),
        end: DateTime.toEpochMillis(DateTime.add(start, { days: 1 })),
      };
    }
    const key = `${day.start} ${visitorKey(visit.by)} ${visit.url}`;
    if (shown.has(key)) continue;
    shown.add(key);
    if (before === undefined || visit.at < before)
      found.push({ url: visit.url, at: visit.at, by: visit.by, title });
  }
  return { visits: found.slice(0, HISTORY_PAGE), more: found.length > HISTORY_PAGE };
};

/** The site of `url` as the history forgets one: its origin, or none for a page with none. */
export const siteOfVisit = (url: string): string | null => {
  const origin = URL.parse(url)?.origin;
  return origin === undefined || origin === "null" ? null : origin;
};
