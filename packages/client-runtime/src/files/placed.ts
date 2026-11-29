// SPDX-License-Identifier: AGPL-3.0-or-later
import type { DraftMention } from "../stores/Drafts.ts";

/**
 * The character that stands for a file in a draft's text: Unicode's object
 * replacement character, which a field draws the file's chip over. A draft's
 * text holds one for each of its files, in the order of its files, so where
 * a mark stands is where its file goes in the message. Text typed or pasted
 * never brings one: a field writes it only for a file, and drops any other.
 */
export const FILE_MARK = "￼";

/**
 * The character that stands for a quoted passage in a draft's text (decision
 * 0118): Unicode's interlinear annotation anchor, which a field draws the
 * passage's chip over. A draft's text holds one for each passage it places,
 * in the order of its passages, so where a mark stands is where its passage
 * goes in the message. As with `FILE_MARK`, text typed or pasted never brings
 * one.
 */
export const QUOTE_MARK = "\uFFF9";

/**
 * The character that stands for a page of the browser the draft asks about
 * (decision 0123): Unicode's interlinear annotation separator, which a field
 * draws the page's chip over. A draft's text holds one for each of its pages,
 * in their order. As with `FILE_MARK`, text typed or pasted never brings one.
 */
export const PAGE_MARK = "\uFFFA";

/** A mark that places something in a draft's text: a file's, a quoted passage's or a page's. */
export type Mark = typeof FILE_MARK | typeof QUOTE_MARK | typeof PAGE_MARK;

/** Whether `char` is a mark that places something. */
export const isMark = (char: string): char is Mark =>
  char === FILE_MARK || char === QUOTE_MARK || char === PAGE_MARK;

/** How many of `mark` `text` holds: by default, how many files it places. */
export const markCount = (text: string, mark: Mark = FILE_MARK): number =>
  text.split(mark).length - 1;

/** Where each `mark` stands in `text`, in order. */
export function markPositions(text: string, mark: Mark = FILE_MARK): ReadonlyArray<number> {
  const positions: Array<number> = [];
  for (let at = text.indexOf(mark); at !== -1; at = text.indexOf(mark, at + 1)) {
    positions.push(at);
  }
  return positions;
}

/** Text and the mentions picked in it, which move with it. */
export interface Writing {
  readonly text: string;
  readonly mentions: ReadonlyArray<DraftMention>;
}

/**
 * `writing` without the marks `drop` picks, by their index among the marks
 * of their kind (files', unless `mark` says), each mention moved back by the
 * marks taken out before it.
 */
export function withoutMarks(
  writing: Writing,
  drop: (index: number) => boolean,
  mark: Mark = FILE_MARK,
): Writing {
  const dropped = markPositions(writing.text, mark).filter((_, index) => drop(index));
  if (dropped.length === 0) return writing;
  let text = "";
  let cursor = 0;
  for (const at of dropped) {
    text += writing.text.slice(cursor, at);
    cursor = at + 1;
  }
  text += writing.text.slice(cursor);
  const mentions = writing.mentions.map((mention) => ({
    ...mention,
    position: mention.position - dropped.filter((at) => at < mention.position).length,
  }));
  return { text, mentions };
}

/**
 * `writing` placing exactly `count` files (or of what `mark` places): marks
 * past `count` go, from the last, and missing ones are added at the end, for
 * files a draft holds that its text does not place.
 */
export function fittedMarks(writing: Writing, count: number, mark: Mark = FILE_MARK): Writing {
  const marks = markCount(writing.text, mark);
  if (marks > count) return withoutMarks(writing, (index) => index >= count, mark);
  if (marks < count) return { ...writing, text: writing.text + mark.repeat(count - marks) };
  return writing;
}

/**
 * `writing` with `count` marks written at `at`, clamped into the text, and
 * the index the first of their files takes among the draft's files: the
 * number of marks before them.
 */
export function insertMarks(
  writing: Writing,
  at: number,
  count: number,
  mark: Mark = FILE_MARK,
): Writing & { readonly index: number } {
  const place = Math.min(Math.max(at, 0), writing.text.length);
  return {
    text: writing.text.slice(0, place) + mark.repeat(count) + writing.text.slice(place),
    mentions: writing.mentions.map((mention) =>
      mention.position >= place ? { ...mention, position: mention.position + count } : mention,
    ),
    index: markCount(writing.text.slice(0, place), mark),
  };
}

/**
 * `writing` placing at most `count` passages: quote marks past `count` go,
 * from the last. A passage past the marks is placed nowhere, and goes above
 * the message's text, as one quoted where nothing places it (the Android
 * app) or kept before drafts placed passages.
 */
export const fittedQuoteMarks = (writing: Writing, count: number): Writing =>
  markCount(writing.text, QUOTE_MARK) > count
    ? withoutMarks(writing, (index) => index >= count, QUOTE_MARK)
    : writing;

const isHigh = (unit: number) => unit >= 0xd800 && unit <= 0xdbff;
const isLow = (unit: number) => unit >= 0xdc00 && unit <= 0xdfff;

/**
 * What a draft sends: its text without marks, trimmed as a message is, and
 * where each of its files stands in that text, by its mark, as
 * `message.send`'s `attachmentOffsets` take them, each passage it places, as
 * a quote's `at` takes it (`quotePlaces`), and each page, as a page's `at`
 * takes it (`pagePlaces`). Something placed in the space trimmed away stands
 * at the edge of the text.
 */
export function placedMessage(draftText: string): {
  readonly text: string;
  readonly offsets: ReadonlyArray<number>;
  readonly quotePlaces: ReadonlyArray<number>;
  readonly pagePlaces: ReadonlyArray<number>;
} {
  let stripped = "";
  const places: Array<{ readonly mark: Mark; readonly at: number }> = [];
  let cursor = 0;
  // Every mark is one UTF-16 code unit.
  for (let at = 0; at < draftText.length; at += 1) {
    const char = draftText.charAt(at);
    if (!isMark(char)) continue;
    stripped += draftText.slice(cursor, at);
    places.push({ mark: char, at: stripped.length });
    cursor = at + 1;
  }
  stripped += draftText.slice(cursor);
  const lead = stripped.length - stripped.trimStart().length;
  const text = stripped.trim();
  const offsetOf = (place: number) => {
    const offset = Math.min(Math.max(place - lead, 0), text.length);
    // A mark the field let between the halves of a character goes after it.
    return offset > 0 &&
      offset < text.length &&
      isHigh(text.charCodeAt(offset - 1)) &&
      isLow(text.charCodeAt(offset))
      ? offset + 1
      : offset;
  };
  const of = (mark: Mark) =>
    places.flatMap((place) => (place.mark === mark ? [offsetOf(place.at)] : []));
  return {
    text,
    offsets: of(FILE_MARK),
    quotePlaces: of(QUOTE_MARK),
    pagePlaces: of(PAGE_MARK),
  };
}
