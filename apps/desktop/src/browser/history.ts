// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserSuggestion } from "@j3-bots/desktop-bridge";
import type { BrowserTabIcon, BrowserTabRef } from "@j3-bots/contracts";
import * as Schema from "effect/Schema";

// Where the browser's shared tabs went, the person's and the bots' alike, for
// the address bar's suggestions. A private tab's pages are never kept.

/** A page a shared tab went to. */
export const Visit = Schema.Struct({
  url: Schema.String.check(Schema.isMaxLength(8192)),
  title: Schema.String.check(Schema.isMaxLength(1024)),
  /** In milliseconds since the epoch. */
  at: Schema.Int,
  byBot: Schema.Boolean,
});
export type Visit = typeof Visit.Type;

/** The history as it is kept on disk: the latest visit to each address, the latest first. */
export const History = Schema.Struct({ visits: Schema.Array(Visit) });

/** How many addresses the history keeps. */
export const HISTORY_SIZE = 2_000;

const TABS_SUGGESTED = 3;
const VISITS_SUGGESTED = 5;
const SITES_SUGGESTED = 8;

/** `visits` with `visit` the latest, any earlier visit to its address dropped. */
export const withVisit = (visits: ReadonlyArray<Visit>, visit: Visit): ReadonlyArray<Visit> => [
  visit,
  ...visits.filter((kept) => kept.url !== visit.url).slice(0, HISTORY_SIZE - 1),
];

/**
 * `visits` with `imported` brought in from another browser: each address by
 * its latest visit, whichever kept it, the latest first, as many as the
 * history keeps. Also how many of `imported` the history keeps.
 */
export const withImported = (
  visits: ReadonlyArray<Visit>,
  imported: ReadonlyArray<Visit>,
): { readonly visits: ReadonlyArray<Visit>; readonly added: number } => {
  const latest = new Map<string, Visit>();
  for (const visit of [...visits, ...imported]) {
    const kept = latest.get(visit.url);
    if (kept === undefined || visit.at > kept.at) latest.set(visit.url, visit);
  }
  const merged = [...latest.values()].toSorted((a, b) => b.at - a.at).slice(0, HISTORY_SIZE);
  // A page counts as added only when the history had no visit of it.
  const had = new Set(visits.map((visit) => visit.url));
  const brought = new Set(imported);
  return {
    visits: merged,
    added: merged.filter((visit) => brought.has(visit) && !had.has(visit.url)).length,
  };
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

/** The icon of a page's site, as the browser keeps it: null for a site it has none of. */
type IconOf = (url: string) => BrowserTabIcon | null;

/**
 * What the address bar suggests for `text`, best first: the open tabs that
 * match ("go to the tab"), then the addresses visited, then searching for
 * it. With nothing typed, the sites visited most, for a new tab.
 */
export const suggestionsFor = (
  text: string,
  tabs: ReadonlyArray<{
    readonly ref: BrowserTabRef;
    readonly url: string;
    readonly title: string;
    readonly icon: BrowserTabIcon | null;
  }>,
  visits: ReadonlyArray<Visit>,
  iconOf: IconOf,
): ReadonlyArray<BrowserSuggestion> => {
  const typed = text.trim().toLowerCase();
  if (typed === "") return mostVisited(visits, iconOf);
  const open = tabs
    .filter((tab) => tab.url !== "" && matchOf(typed, tab) > 0)
    .toSorted((a, b) => matchOf(typed, b) - matchOf(typed, a))
    .slice(0, TABS_SUGGESTED);
  const openUrls = new Set(open.map((tab) => tab.url));
  const visited = visits
    .filter((visit) => !openUrls.has(visit.url) && matchOf(typed, visit) > 0)
    .toSorted((a, b) => matchOf(typed, b) - matchOf(typed, a) || b.at - a.at)
    .slice(0, VISITS_SUGGESTED);
  return [
    ...open.map((tab) => ({
      _tag: "tab" as const,
      tab: tab.ref,
      url: tab.url,
      title: tab.title,
      icon: tab.icon,
    })),
    ...visited.map((visit) => visitedOf(visit, iconOf)),
    { _tag: "search", text: text.trim() },
  ];
};

const visitedOf = (visit: Visit, iconOf: IconOf): BrowserSuggestion => ({
  _tag: "visited",
  ...visit,
  icon: iconOf(visit.url),
});

/** The sites visited most, each by its latest visit, the most visited first. */
const mostVisited = (
  visits: ReadonlyArray<Visit>,
  iconOf: IconOf,
): ReadonlyArray<BrowserSuggestion> => {
  const sites = new Map<string, { readonly latest: Visit; count: number }>();
  for (const visit of visits) {
    const origin = URL.parse(visit.url)?.origin;
    if (origin === undefined || origin === "null") continue;
    const site = sites.get(origin);
    if (site === undefined) sites.set(origin, { latest: visit, count: 1 });
    else site.count += 1;
  }
  return [...sites.values()]
    .toSorted((a, b) => b.count - a.count || b.latest.at - a.latest.at)
    .slice(0, SITES_SUGGESTED)
    .map(({ latest }) => visitedOf(latest, iconOf));
};

/** How many visits the history page reads at a time. */
export const HISTORY_PAGE = 200;

/**
 * The visits the history page shows: those whose title or address holds
 * every word of `text`, the latest first, from before `before` when it is
 * given, `HISTORY_PAGE` at most, and whether there are more.
 */
export const historyPage = (
  visits: ReadonlyArray<Visit>,
  text: string,
  before: number | undefined,
): { readonly visits: ReadonlyArray<Visit>; readonly more: boolean } => {
  const words = text
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word !== "");
  const found = visits.filter(
    (visit) =>
      (before === undefined || visit.at < before) &&
      words.every((word) => `${visit.title} ${visit.url}`.toLowerCase().includes(word)),
  );
  return { visits: found.slice(0, HISTORY_PAGE), more: found.length > HISTORY_PAGE };
};

/** The site of `url` as the history forgets one: its origin, or none for a page with none. */
export const siteOfVisit = (url: string): string | null => {
  const origin = URL.parse(url)?.origin;
  return origin === undefined || origin === "null" ? null : origin;
};
