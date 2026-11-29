// SPDX-License-Identifier: AGPL-3.0-or-later
import { type AskedPage, MAX_MESSAGE_PAGES, type MessagePage } from "@j3-bots/contracts";
import {
  fittedMarks,
  insertMarks,
  PAGE_MARK,
  withoutMarks,
  type Writing,
} from "../files/placed.ts";

/**
 * Pages of J3 Bots' browser a message asks its bot about (decision 0123):
 * each stands in the text where the operator put it, as a chip, by its
 * `PAGE_MARK`, one for each of the draft's pages, in their order.
 */

const PAGE_KEY = "page:";

/**
 * What tells a page apart from the others of a draft: its tab, its address,
 * and what on it was asked about. A field keys the page's chip by it.
 */
export const pageKey = (page: AskedPage): string => {
  const { asked } = page;
  const what =
    asked._tag === "selection"
      ? asked.text
      : asked._tag === "link" || asked._tag === "image"
        ? (asked.url ?? "")
        : "";
  return `${PAGE_KEY}${page.tab}\u0000${page.url}\u0000${asked._tag}\u0000${what}`;
};

/** The site of `url` as a person names it: its host, without `www.`; the address itself when it has none. */
export const pageSite = (url: string): string => {
  if (!URL.canParse(url)) return url;
  const { host } = new URL(url);
  return host === "" ? url : host.replace(/^www\./u, "");
};

/** What a page's chip calls the page: its title, or its site when it has none. */
export const pageTitle = (page: AskedPage): string => page.title.trim() || pageSite(page.url);

/**
 * What a page's chip reads before the page's title, on one line: the words
 * the operator selected, or a link's words, or its address without its
 * scheme when it has none. `null` for the page itself and for an image,
 * which a chip names in words of its own.
 */
export const pageWords = (page: AskedPage): string | null => {
  const { asked } = page;
  const line = (text: string) => text.replace(/\s+/gu, " ").trim();
  switch (asked._tag) {
    case "selection":
      return line(asked.text);
    case "link":
      return asked.text === undefined ? asked.url.replace(/^https?:\/\//u, "") : line(asked.text);
    case "image":
    case "page":
      return null;
  }
};

/** The address a tap on a page's chip opens: the link it asks about, or else the page. */
export const pageOpens = (page: AskedPage): string =>
  page.asked._tag === "link" ? page.asked.url : page.url;

/** A draft's writing with the pages it asks about, which its page marks place in order. */
export interface PagedWriting extends Writing {
  readonly pages: ReadonlyArray<AskedPage>;
}

/**
 * `writing` asking about `page` too, its mark at `at` in the text, among the
 * pages where that mark is. A page the draft already asks about stays where
 * it is. `full` when the draft asks about `MAX_MESSAGE_PAGES` already.
 */
export const pagedAt = <W extends PagedWriting>(
  writing: W,
  page: AskedPage,
  at: number,
): W | "full" => {
  const key = pageKey(page);
  if (writing.pages.some((each) => pageKey(each) === key)) return writing;
  if (writing.pages.length >= MAX_MESSAGE_PAGES) return "full";
  const marked = insertMarks(writing, at, 1, PAGE_MARK);
  return {
    ...writing,
    text: marked.text,
    mentions: marked.mentions,
    pages: writing.pages.toSpliced(marked.index, 0, page),
  };
};

/** `writing` without its page at `index`, nor that page's mark. */
export const unpagedAt = <W extends PagedWriting>(writing: W, index: number): W =>
  index < 0 || index >= writing.pages.length
    ? writing
    : {
        ...writing,
        ...withoutMarks(writing, (mark) => mark === index, PAGE_MARK),
        pages: writing.pages.toSpliced(index, 1),
      };

/**
 * What a draft that asked about `pages` asks about once its text is
 * `writing`, and that text with one page mark for each. `order` names, by
 * key, what the new text's marks place, as a field that draws them tells
 * it: a page it no longer names was taken out with its chip, and a chip of
 * a page the draft no longer holds, as an undo draws back, goes with its
 * mark. Without it the pages stay, and the text is made to place them all.
 */
export const rewrittenPages = (
  pages: ReadonlyArray<AskedPage>,
  writing: Writing,
  order?: ReadonlyArray<string>,
): { readonly writing: Writing; readonly pages: ReadonlyArray<AskedPage> } => {
  if (order === undefined) {
    return { writing: fittedMarks(writing, pages.length, PAGE_MARK), pages };
  }
  const byKey = new Map(pages.map((page) => [pageKey(page), page]));
  const marked = order.filter((key) => key.startsWith(PAGE_KEY));
  const taken = new Set<string>();
  const gone = new Set<number>();
  const next: Array<AskedPage> = [];
  marked.forEach((key, index) => {
    const page = byKey.get(key);
    if (page === undefined || taken.has(key)) {
      gone.add(index);
      return;
    }
    taken.add(key);
    next.push(page);
  });
  const kept =
    gone.size === 0 ? writing : withoutMarks(writing, (index) => gone.has(index), PAGE_MARK);
  const same = next.length === pages.length && next.every((page, index) => page === pages[index]);
  return {
    writing: fittedMarks(kept, next.length, PAGE_MARK),
    pages: same ? pages : next,
  };
};

/** Whether two lists hold the same pages, in the same order. */
export const samePages = (one: ReadonlyArray<AskedPage>, other: ReadonlyArray<AskedPage>) =>
  one.length === other.length &&
  one.every((page, index) => {
    const twin = other[index];
    return twin !== undefined && pageKey(page) === pageKey(twin);
  });

/**
 * `pages` as a draft sends them: each at the place of its mark in the
 * message's text (`placedMessage`'s `pagePlaces`), in order, and one its
 * text lost the mark of at the end of `text`.
 */
export const sentPages = (
  pages: ReadonlyArray<AskedPage>,
  places: ReadonlyArray<number>,
  text: string,
): ReadonlyArray<MessagePage> =>
  pages.map((page, index) => ({ ...page, at: places[index] ?? text.length }));
