// SPDX-License-Identifier: AGPL-3.0-or-later
import { type BrowserVisit, BrowserVisitor } from "@j3-bots/desktop-bridge";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

// Where the browser's shared tabs went, the person's and the bots' alike, for
// the address bar's suggestions (`suggestions.ts`) and the history page. A private tab's pages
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
