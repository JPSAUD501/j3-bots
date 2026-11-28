// SPDX-License-Identifier: AGPL-3.0-or-later
import { type BrowserSuggestion, type BrowserVisit, BrowserVisitor } from "@j3-bots/desktop-bridge";
import type { BrowserTabIcon, BrowserTabRef } from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";
import { addressTyped } from "./address.ts";

// Where the browser's shared tabs went, the person's and the bots' alike, for
// the address bar's suggestions and the history page. A private tab's pages
// are never kept. As in Chromium, a page has one row, with the title it had
// last, and each visit to it is kept apart, with who made it: a bot's visit
// never stands for the person's.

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
});
export type Visit = typeof Visit.Type;

/** The history: a row for each page, and its visits, the latest first. */
const CurrentHistory = Schema.Struct({ pages: Schema.Array(Page), visits: Schema.Array(Visit) });
export type History = typeof CurrentHistory.Type;

/** The history as 0.16 kept it: the latest visit to each address, and whether a bot made it. */
const HistoryOf016 = Schema.Struct({
  visits: Schema.Array(
    Schema.Struct({ url: Url, title: Title, at: Schema.Int, byBot: Schema.Boolean }),
  ),
});

/** The history as it is kept on disk; one 0.16 kept is read too, and written anew. */
export const History = Schema.Union([
  CurrentHistory,
  HistoryOf016.pipe(
    Schema.decodeTo(CurrentHistory, {
      decode: SchemaGetter.transform(({ visits }) => ({
        pages: visits.map(({ url, title }) => ({ url, title })),
        visits: visits.map(({ url, at, byBot }) => ({
          url,
          at,
          by: byBot ? { _tag: "bot" as const, bot: null } : { _tag: "person" as const },
        })),
      })),
      encode: SchemaGetter.forbidden(() => "the history is written in its current shape"),
    }),
  ),
]);

export const EMPTY_HISTORY: History = { pages: [], visits: [] };

/** How many addresses the history keeps. */
export const HISTORY_SIZE = 2_000;
/** How many visits it keeps, to those addresses. */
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

/**
 * `pages` and `visits` as the history keeps them: the latest visits first,
 * `VISITS_KEPT` at most, to the `HISTORY_SIZE` addresses visited last, and
 * a row for each of those addresses alone.
 */
const kept = (pages: ReadonlyArray<Page>, visits: ReadonlyArray<Visit>): History => {
  const latest = visits.toSorted((a, b) => b.at - a.at).slice(0, VISITS_KEPT);
  const urls = new Set<string>();
  for (const visit of latest) {
    if (urls.size === HISTORY_SIZE) break;
    urls.add(visit.url);
  }
  return {
    pages: pages.filter((page) => urls.has(page.url)),
    visits: latest.filter((visit) => urls.has(visit.url)),
  };
};

/** `history` with `visit` kept, and its page titled as it was then, if it had a title yet. */
export const withVisit = (history: History, visit: BrowserVisit): History => {
  const page = history.pages.find((kept) => kept.url === visit.url);
  return kept(
    [
      { url: visit.url, title: visit.title === "" ? (page?.title ?? "") : visit.title },
      ...history.pages.filter((kept) => kept !== page),
    ],
    [{ url: visit.url, at: visit.at, by: visit.by }, ...history.visits],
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

/** A page as the address bar weighs it: its latest visit, how many, and who went there. */
interface Visited {
  readonly url: string;
  readonly title: string;
  readonly at: number;
  readonly count: number;
  readonly by: BrowserVisitor;
}

/** Each page of `history`, the one visited last first. */
const visitedPages = (history: History): ReadonlyArray<Visited> => {
  const titles = new Map(history.pages.map((page) => [page.url, page.title]));
  const pages = new Map<string, { at: number; count: number; by: BrowserVisitor }>();
  for (const visit of history.visits) {
    const page = pages.get(visit.url);
    if (page === undefined) pages.set(visit.url, { at: visit.at, count: 1, by: visit.by });
    else {
      page.count += 1;
      // The person's own visit names the page as theirs, however many a bot made since.
      if (visit.by._tag === "person") page.by = visit.by;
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

/**
 * Whether `url` completes what was typed, as Chromium's address bar
 * completes it inline: past the scheme and `www.` of both, the address
 * starts with it. A scheme typed must be the address's own.
 */
const completes = (typed: string, url: string): boolean => {
  const scheme = /^(https?):\/\//i.exec(typed)?.[1];
  if (scheme !== undefined && URL.parse(url)?.protocol !== `${scheme.toLowerCase()}:`) return false;
  const start = bare(typed);
  return start !== "" && bare(url).startsWith(start);
};

/** The icon of a page's site, as the browser keeps it: null for a site it has none of. */
type IconOf = (url: string) => BrowserTabIcon | null;

/**
 * What the address bar suggests for `text`, the one Enter takes first, as
 * Chromium's does: the page visited most that completes it, when `complete`
 * allows one, else what was typed, to go to as an address or to search for.
 * Then what was typed, when a page came first; then the open tabs that hold
 * it ("go to the tab"), then the pages visited that hold it, which never
 * come first. With nothing typed, the sites visited most, for a new tab.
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
): ReadonlyArray<BrowserSuggestion> => {
  const shown = text.trim();
  const typed = shown.toLowerCase();
  if (typed === "") return mostVisited(history, iconOf);
  const pages = visitedPages(history);
  const completion = complete
    ? pages
        .filter((page) => completes(typed, page.url))
        .toSorted((a, b) => b.count - a.count || b.at - a.at)[0]
    : undefined;
  const address = addressTyped(shown);
  const asTyped: ReadonlyArray<BrowserSuggestion> =
    address === null
      ? [{ _tag: "search", text: shown }]
      : address === completion?.url
        ? []
        : [{ _tag: "go", url: address }];
  const open = tabs
    .filter((tab) => tab.url !== "" && matchOf(typed, tab) > 0)
    .toSorted((a, b) => matchOf(typed, b) - matchOf(typed, a))
    .slice(0, TABS_SUGGESTED);
  const openUrls = new Set(open.map((tab) => tab.url));
  const visited = pages
    .filter((page) => page !== completion && !openUrls.has(page.url) && matchOf(typed, page) > 0)
    .toSorted((a, b) => matchOf(typed, b) - matchOf(typed, a) || b.at - a.at)
    .slice(0, VISITS_SUGGESTED);
  return [
    ...(completion === undefined ? [] : [visitedOf(completion, iconOf)]),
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
    if (site === undefined) sites.set(origin, { latest: page, count: 1 });
    else site.count += 1;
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

/** The day of the system's calendar `at` falls on, as the history page heads its visits. */
const dayOf = (at: number, zone: DateTime.TimeZone) => {
  const { year, month, day } = DateTime.toParts(DateTime.makeZonedUnsafe(at, { timeZone: zone }));
  return `${year}-${month}-${day}`;
};

/**
 * The visits the history page shows: those whose page's title or address
 * holds every word of `text`, the latest first, from before `before` when it
 * is given, `HISTORY_PAGE` at most, and whether there are more. As in
 * Chromium, a page shows once a day for each who went there: their latest
 * visit that day.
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
  const shown = new Set<string>();
  const found: Array<BrowserVisit> = [];
  for (const visit of history.visits) {
    const title = titles.get(visit.url) ?? "";
    if (!words.every((word) => `${title} ${visit.url}`.toLowerCase().includes(word))) continue;
    const key = `${dayOf(visit.at, zone)} ${visitorKey(visit.by)} ${visit.url}`;
    if (shown.has(key)) continue;
    shown.add(key);
    if (before === undefined || visit.at < before) found.push({ ...visit, title });
  }
  return { visits: found.slice(0, HISTORY_PAGE), more: found.length > HISTORY_PAGE };
};

/** The site of `url` as the history forgets one: its origin, or none for a page with none. */
export const siteOfVisit = (url: string): string | null => {
  const origin = URL.parse(url)?.origin;
  return origin === undefined || origin === "null" ? null : origin;
};
