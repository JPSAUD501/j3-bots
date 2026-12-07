// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Schema from "effect/Schema";
import type { History, Visit } from "../history.ts";
import type { HistoryStore } from "../historyStore.ts";
import { refuse, type Router } from "./router.ts";

// `chrome.history` over the desktop's own history (`history.ts`): the pages
// the person went to in the shared tabs. A bot's visits are the bots' own,
// as in the address bar's suggestions, and no extension reads them; a
// deletion forgets every visit it names, the bots' too, as the history
// page's does. Electron tells no transition, so a visit is a `link`, or a
// `reload`; how often an address was typed is not known (`typedCount` 0).
// What is searched follows Chrome's documentation
// (**Read**, https://developer.chrome.com/docs/extensions/reference/api/history):
// the last day unless told otherwise, 100 pages at most, the latest first.

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_RESULTS = 100;

const opt = Schema.optional;
const Query = Schema.Struct({
  text: Schema.String,
  startTime: opt(Schema.Finite),
  endTime: opt(Schema.Finite),
  maxResults: opt(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
});
const UrlDetails = Schema.Struct({ url: Schema.String });
const AddDetails = Schema.Struct({
  url: Schema.String,
  title: opt(Schema.String),
  transition: opt(Schema.String),
  visitTime: opt(Schema.Finite),
});
const Range = Schema.Struct({ startTime: Schema.Finite, endTime: Schema.Finite });

/** A page as the extensions are told it: `history.HistoryItem`. */
export interface HistoryItem {
  readonly id: string;
  readonly url: string;
  readonly title: string;
  readonly lastVisitTime: number;
  readonly visitCount: number;
  readonly typedCount: number;
}

/** A stable id for the page at `url`, as Chrome's row id: a number, as text. */
export const pageIdOf = (url: string): string => {
  // FNV-1a, 32 bits.
  let hash = 0x811c9dc5;
  for (let at = 0; at < url.length; at += 1) {
    hash ^= url.charCodeAt(at);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return String(hash);
};

const isPersons = (visit: Visit) => visit.by._tag === "person";

/** The page at `url` as the extensions see it, from the person's visits to it, or none. */
const itemOf = (history: History, url: string, title: string): HistoryItem | null => {
  const visits = history.visits.filter((visit) => visit.url === url && isPersons(visit));
  const last = visits[0];
  if (last === undefined) return null;
  return {
    id: pageIdOf(url),
    url,
    title,
    lastVisitTime: last.at,
    visitCount: visits.filter((visit) => visit.reload !== true).length,
    typedCount: 0,
  };
};

/**
 * The pages the person went to between `start` and `end` whose title or
 * address holds every word of `text`, the one visited last first, at most
 * `max` of them.
 */
export const searchHistory = (
  history: History,
  asked: {
    readonly text: string;
    readonly start: number;
    readonly end: number;
    readonly max: number;
  },
): ReadonlyArray<HistoryItem> => {
  const words = asked.text
    .toLocaleLowerCase()
    .split(/\s+/)
    .filter((word) => word !== "");
  const titles = new Map(history.pages.map((page) => [page.url, page.title]));
  const found: Array<HistoryItem> = [];
  const seen = new Set<string>();
  // The visits are the latest first: each page comes at its latest visit in the span.
  for (const visit of history.visits) {
    if (found.length >= asked.max) break;
    if (!isPersons(visit) || visit.at < asked.start || visit.at > asked.end) continue;
    if (seen.has(visit.url)) continue;
    seen.add(visit.url);
    const title = titles.get(visit.url) ?? "";
    const haystack = `${title} ${visit.url}`.toLocaleLowerCase();
    if (!words.every((word) => haystack.includes(word))) continue;
    const item = itemOf(history, visit.url, title);
    if (item !== null) found.push({ ...item, lastVisitTime: visit.at });
  }
  return found;
};

/** An address a visit may be kept at: a web page's. */
const keepable = (url: string) => {
  const parsed = URL.parse(url);
  if (parsed === null) refuse("Invalid URL.");
  return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.href : null;
};

export const makeHistoryApi = (options: {
  readonly router: Router;
  readonly history: HistoryStore;
  readonly now: () => number;
}) => {
  const { router, history } = options;
  const permission = "history";

  router.handle("history.search", {
    permission,
    args: Schema.Tuple([Query]),
    run: (_caller, [query]) => {
      const now = options.now();
      return searchHistory(history.history(), {
        text: query.text,
        start: query.startTime ?? now - DAY_MS,
        end: query.endTime ?? now,
        max:
          query.maxResults === undefined || query.maxResults === 0 ? MAX_RESULTS : query.maxResults,
      });
    },
  });
  router.handle("history.getVisits", {
    permission,
    args: Schema.Tuple([UrlDetails]),
    run: (_caller, [details]) => {
      const url = URL.parse(details.url)?.href ?? details.url;
      const id = pageIdOf(url);
      return history
        .history()
        .visits.filter((visit) => visit.url === url && isPersons(visit))
        .toReversed()
        .map((visit) => ({
          id,
          visitId: `${id}-${visit.at}`,
          visitTime: visit.at,
          referringVisitId: "0",
          transition: visit.reload === true ? "reload" : "link",
          isLocal: true,
        }));
    },
  });
  router.handle("history.addUrl", {
    permission,
    args: Schema.Tuple([AddDetails]),
    run: (_caller, [details]) => {
      const url = keepable(details.url);
      // As Chromium's `CanAddURL`, a page of no site is not kept, and the call still succeeds.
      if (url === null) return;
      const page = history.history().pages.find((each) => each.url === url);
      history.visited(
        {
          url,
          title: details.title ?? page?.title ?? "",
          at: Math.round(details.visitTime ?? options.now()),
          by: { _tag: "person" },
        },
        details.transition === "reload",
      );
    },
  });
  router.handle("history.deleteUrl", {
    permission,
    args: Schema.Tuple([UrlDetails]),
    run: (_caller, [details]) => {
      const url = URL.parse(details.url)?.href;
      if (url === undefined) refuse("Invalid URL.");
      history.forget((visit) => visit.url === url);
    },
  });
  router.handle("history.deleteRange", {
    permission,
    args: Schema.Tuple([Range]),
    run: (_caller, [range]) =>
      history.forget((visit) => visit.at >= range.startTime && visit.at <= range.endTime),
  });
  router.handle("history.deleteAll", {
    permission,
    args: Schema.Tuple([]),
    run: () => history.forget(() => true),
  });

  history.watch((change) => {
    if (change._tag === "visited") {
      const { visit } = change;
      if (!isPersons(visit)) return;
      const now = history.history();
      const title = now.pages.find((page) => page.url === visit.url)?.title ?? "";
      const item = itemOf(now, visit.url, title);
      if (item !== null) router.emit("history.onVisited", () => [item]);
      return;
    }
    router.emit("history.onVisitRemoved", () => [
      change.emptied ? { allHistory: true, urls: [] } : { allHistory: false, urls: change.gone },
    ]);
  });
};
