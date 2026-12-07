// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  HISTORY_DAYS,
  type HistoryPage,
  MAX_HISTORY_PAGES,
  MAX_HISTORY_VISITS,
} from "./protocol.ts";

// The browser's history as the link brings it to J3 Bots' on this computer
// (decision 0159): read from `chrome.history`, its pages of the web in the
// last `HISTORY_DAYS`, each with every visit the browser holds there. What
// changes while the app is not reached waits in a queue the extension keeps,
// as the pages to read again and those the browser removed: past
// `MAX_QUEUED` of either, the whole history is read again instead.

/** A page of `chrome.history.search`, as far as the link reads it. */
interface ChromeHistoryItem {
  readonly url?: string | undefined;
  readonly title?: string | undefined;
}

/** A visit of `chrome.history.getVisits`. */
interface ChromeVisit {
  readonly visitTime?: number | undefined;
  readonly transition: string;
}

/** What the link takes of `chrome.history`. */
export interface HistoryApi {
  readonly search: (query: {
    readonly text: string;
    readonly startTime: number;
    readonly maxResults: number;
  }) => Promise<ReadonlyArray<ChromeHistoryItem>>;
  readonly visits: (url: string) => Promise<ReadonlyArray<ChromeVisit>>;
}

/** What waits to be told to the app. */
export interface HistoryQueue {
  /** The whole history is to be read again. */
  readonly whole: boolean;
  /** Pages visited, to read again. */
  readonly urls: ReadonlyArray<string>;
  /** Pages the browser removed. */
  readonly forgotten: ReadonlyArray<string>;
}

export const NOTHING_QUEUED: HistoryQueue = { whole: false, urls: [], forgotten: [] };
const WHOLE: HistoryQueue = { whole: true, urls: [], forgotten: [] };

/** The most pages of either list the queue keeps. */
export const MAX_QUEUED = 1_000;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Whether `url` is a page of the web J3 Bots' history keeps. */
const isWebPage = (url: string) => {
  if (url.length > 8192) return false;
  const protocol = URL.parse(url)?.protocol;
  return protocol === "https:" || protocol === "http:";
};

/** `queue` with `url` visited. */
export const queueVisited = (queue: HistoryQueue, url: string): HistoryQueue => {
  if (queue.whole || !isWebPage(url)) return queue;
  const forgotten = queue.forgotten.filter((each) => each !== url);
  if (queue.urls.includes(url)) return { ...queue, forgotten };
  if (queue.urls.length >= MAX_QUEUED) return WHOLE;
  return { whole: false, urls: [...queue.urls, url], forgotten };
};

/** `queue` with `urls` removed by the browser, or all of its history (`all`). */
export const queueForgotten = (
  queue: HistoryQueue,
  urls: ReadonlyArray<string>,
  all: boolean,
): HistoryQueue => {
  if (all || queue.whole) return WHOLE;
  const gone = urls.filter(isWebPage);
  const forgotten = [...new Set([...queue.forgotten, ...gone])];
  if (forgotten.length > MAX_QUEUED) return WHOLE;
  return { whole: false, urls: queue.urls.filter((url) => !gone.includes(url)), forgotten };
};

/** `queue` without what was told of it, `told`: anything queued since stays. */
export const queueTold = (queue: HistoryQueue, told: HistoryQueue): HistoryQueue => {
  if (queue.whole && !told.whole) return queue;
  return {
    whole: false,
    urls: queue.urls.filter((url) => !told.urls.includes(url)),
    forgotten: queue.forgotten.filter((url) => !told.forgotten.includes(url)),
  };
};

/**
 * The pages of the history, at `now`: `only` those, or the ones visited
 * last, up to `MAX_HISTORY_PAGES`, each with its visits in the last
 * `HISTORY_DAYS`, the latest first, and no more visits than
 * `MAX_HISTORY_VISITS` in all: a page of `only` past them is left for the
 * next read. A page of `only` with no visit left is there with none.
 */
export const readHistory = async (
  api: HistoryApi,
  now: number,
  only?: ReadonlyArray<string>,
): Promise<ReadonlyArray<HistoryPage>> => {
  const since = now - HISTORY_DAYS * DAY_MS;
  const items = await api.search({ text: "", startTime: since, maxResults: MAX_HISTORY_PAGES });
  const titles = new Map<string, string>();
  for (const item of items)
    if (item.url !== undefined && !titles.has(item.url)) titles.set(item.url, item.title ?? "");
  const urls = (only ?? [...titles.keys()]).filter(isWebPage).slice(0, MAX_HISTORY_PAGES);
  const pages: Array<HistoryPage> = [];
  let left = MAX_HISTORY_VISITS;
  for (const url of urls) {
    // Past the visits one message carries, the rest wait for the next.
    if (left === 0) break;
    const visits = (await api.visits(url))
      .flatMap((visit) =>
        visit.visitTime === undefined || visit.visitTime < since
          ? []
          : [
              {
                at: Math.floor(visit.visitTime),
                ...(visit.transition === "reload" ? { reload: true as const } : {}),
              },
            ],
      )
      .toSorted((a, b) => b.at - a.at)
      .slice(0, left);
    left -= visits.length;
    if (visits.length === 0 && only === undefined) continue;
    pages.push({ url, title: (titles.get(url) ?? "").slice(0, 1024), visits });
  }
  return pages;
};
