// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { WebContents } from "electron";
import { ISOLATED_WORLD } from "./worlds.ts";

// Copy link to highlight, as Chrome's: a link to the page whose text
// fragment (`#:~:text=`, WICG Scroll to Text Fragment) has the browser that
// opens it scroll to the selection and highlight it. The page's text is read
// in a world apart from the page's, as a browser finds in a page: what shows,
// a space for each run of whitespace and a line between two blocks. The
// directive is then made here, as short as it can be while the first match
// a browser finds for it is the selection itself.

/** The longest selection named whole; a longer one is named by its first and last words. */
const EXACT_MAX = 300;
/** The most words a range's start or end, or the context on either side, takes. */
const RANGE_WORDS_MAX = 10;
const CONTEXT_WORDS_MAX = 5;
/** The most text read of a page: past it, no link is made. */
const PAGE_TEXT_MAX = 5_000_000;

/** A text directive's parts, as the address carries them. */
interface Directive {
  readonly prefix: string;
  readonly start: string;
  readonly end: string;
  readonly suffix: string;
}

const wordChar = (char: string | undefined) => char !== undefined && /[\p{L}\p{N}_]/u.test(char);
const space = (char: string | undefined) => char === " " || char === "\n";

/** Whether `at` is a word's edge in `text`: no word runs across it. */
const boundary = (text: string, at: number) => !(wordChar(text[at - 1]) && wordChar(text[at]));

/** The places, in order, where `term` stands in `text` as whole words, from `from`. */
function* wholeWords(text: string, term: string, from: number) {
  for (let at = text.indexOf(term, from); at !== -1; at = text.indexOf(term, at + 1)) {
    if (boundary(text, at) && boundary(text, at + term.length)) yield at;
  }
}

/** Past `at`, the spaces of one block: where the next word starts, if one follows in it. */
const skipSpaces = (text: string, at: number) => {
  let next = at;
  while (text[next] === " ") next += 1;
  return next;
};

/**
 * The first match a browser finds for `directive` in `text`, as its start
 * and end, as the spec's matching finds it within this model of the page:
 * the prefix right before the start and the suffix right after the end,
 * across any spaces, each as whole words.
 */
export const firstMatch = (
  text: string,
  directive: Directive,
): { readonly start: number; readonly end: number } | null => {
  for (const at of wholeWords(text, directive.start, 0)) {
    if (directive.prefix !== "") {
      let before = at;
      while (text[before - 1] === " ") before -= 1;
      if (!text.slice(0, before).endsWith(directive.prefix)) continue;
      if (!boundary(text, before - directive.prefix.length)) continue;
    }
    let end = at + directive.start.length;
    if (directive.end !== "") {
      const found = wholeWords(text, directive.end, end).next();
      if (found.done === true) return null;
      end = found.value + directive.end.length;
    }
    if (directive.suffix !== "") {
      const after = skipSpaces(text, end);
      if (!text.startsWith(directive.suffix, after)) continue;
      if (!boundary(text, after + directive.suffix.length)) continue;
    }
    return { start: at, end };
  }
  return null;
};

/** The `count` words of `text` before `at`, within its block; fewer where the block starts. */
const wordsBefore = (text: string, at: number, count: number) => {
  const block = text.lastIndexOf("\n", at - 1) + 1;
  const words = text
    .slice(block, at)
    .trim()
    .split(" ")
    .filter((word) => word !== "");
  return words.slice(Math.max(0, words.length - count)).join(" ");
};

/** The `count` words of `text` after `at`, within its block; fewer where the block ends. */
const wordsAfter = (text: string, at: number, count: number) => {
  const next = text.indexOf("\n", at);
  const words = text
    .slice(at, next === -1 ? text.length : next)
    .trim()
    .split(" ")
    .filter((word) => word !== "");
  return words.slice(0, count).join(" ");
};

/** A term as a text directive carries it: `-`, `,` and `&` escaped too. */
const encoded = (term: string) => encodeURIComponent(term).replaceAll("-", "%2D");

const written = ({ prefix, start, end, suffix }: Directive) =>
  `text=${[
    prefix === "" ? "" : `${encoded(prefix)}-`,
    encoded(start),
    end === "" ? "" : encoded(end),
    suffix === "" ? "" : `-${encoded(suffix)}`,
  ]
    .filter((part) => part !== "")
    .join(",")}`;

/**
 * The text directive (`text=…`) whose first match in `pageText` is the
 * text between `from` and `to`, widened to whole words; `null` when none
 * within the most words it may take is. `pageText` is the page as read for
 * it: one space between words, a line between blocks.
 */
export const textDirectiveOf = (pageText: string, from: number, to: number): string | null => {
  // Matched without regard to case, as a browser does, and named in the page's own case; a
  // text whose length its lower case changes is matched as it is.
  const lower = pageText.toLowerCase();
  const text = lower.length === pageText.length ? lower : pageText;
  let start = from;
  let end = to;
  while (start > 0 && wordChar(text[start - 1]) && wordChar(text[start])) start -= 1;
  while (end < text.length && wordChar(text[end - 1]) && wordChar(text[end])) end += 1;
  while (start < end && space(text[start])) start += 1;
  while (end > start && space(text[end - 1])) end -= 1;
  if (start >= end) return null;
  const selected = pageText.slice(start, end);

  const unique = (directive: Directive) => {
    const match = firstMatch(text, {
      prefix: directive.prefix.toLowerCase(),
      start: directive.start.toLowerCase(),
      end: directive.end.toLowerCase(),
      suffix: directive.suffix.toLowerCase(),
    });
    return match !== null && match.start === start && match.end === end;
  };
  const withContext = (named: Pick<Directive, "start" | "end">) => {
    for (let words = 0; words <= CONTEXT_WORDS_MAX; words += 1) {
      const directive = {
        ...named,
        prefix: words === 0 ? "" : wordsBefore(pageText, start, words),
        suffix: words === 0 ? "" : wordsAfter(pageText, end, words),
      };
      if (unique(directive)) return written(directive);
    }
    return null;
  };

  if (!selected.includes("\n") && selected.length <= EXACT_MAX) {
    return withContext({ start: selected, end: "" });
  }
  // A range: its first words, in its first block, and its last, in its last.
  const first = selected.slice(0, selected.includes("\n") ? selected.indexOf("\n") : undefined);
  const last = selected.slice(selected.lastIndexOf("\n") + 1);
  const firstWords = first.split(" ");
  const lastWords = last.split(" ");
  for (let words = 1; words <= RANGE_WORDS_MAX; words += 1) {
    const named = {
      start: firstWords.slice(0, words).join(" "),
      end: lastWords.slice(Math.max(0, lastWords.length - words)).join(" "),
    };
    // A range whose start and end would meet names the selection whole.
    if (!selected.includes("\n") && named.start.length + named.end.length >= selected.length) break;
    const bare = { ...named, prefix: "", suffix: "" };
    if (unique(bare)) return written(bare);
  }
  return withContext({
    start: firstWords.slice(0, RANGE_WORDS_MAX).join(" "),
    end: lastWords.slice(Math.max(0, lastWords.length - RANGE_WORDS_MAX)).join(" "),
  });
};

/** `page` with `directive` as its text fragment, in place of any it had; its own fragment kept. */
export const highlightLink = (page: string, directive: string): string => {
  const url = new URL(page);
  const fragment = url.hash.split(":~:")[0] ?? "";
  url.hash = "";
  return `${url.href}${fragment === "" ? "#" : fragment}:~:${directive}`;
};

/**
 * Reads the page's text as a browser finds in it, with the selection's
 * place in it: a space for each run of whitespace, a line where the nearest
 * block around the text changes, nothing of what does not show.
 */
const READ_SELECTION = `(() => {
  const selection = getSelection();
  if (selection === null || selection.rangeCount === 0 || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  const blocks = new Map();
  const blockOf = (element) => {
    let at = element;
    while (at !== null && at !== document.body) {
      let block = blocks.get(at);
      if (block === undefined) {
        const display = getComputedStyle(at).display;
        block = !(display === "inline" || display === "contents" || display.startsWith("ruby"));
        blocks.set(at, block);
      }
      if (block) return at;
      at = at.parentElement;
    }
    return document.body;
  };
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: (node) =>
      node.nodeType === Node.TEXT_NODE ? NodeFilter.FILTER_ACCEPT
        : ["script", "style", "noscript", "template"].includes(node.localName) || !node.checkVisibility()
          ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP,
  });
  let text = "";
  let start = -1;
  let end = -1;
  let block = null;
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const data = node.data;
    const here = blockOf(node.parentElement);
    if (here !== block && text !== "") text = text.replace(/ $/, "") + "\\n";
    block = here;
    const inRange = range.comparePoint(node, data.length) >= 0 && range.comparePoint(node, 0) <= 0;
    const lo = node === range.startContainer ? range.startOffset : 0;
    const hi = node === range.endContainer ? range.endOffset : data.length;
    for (let index = 0; index < data.length; index += 1) {
      const char = data[index];
      if (/\\s/.test(char)) {
        if (text === "" || text.endsWith(" ") || text.endsWith("\\n")) continue;
        text += " ";
      } else text += char;
      if (inRange && index >= lo && index < hi) {
        if (start === -1) start = text.length - 1;
        end = text.length;
      }
    }
    if (text.length > ${PAGE_TEXT_MAX}) return null;
  }
  return start === -1 ? null : { text, start, end };
})()`;

const PageSelection = Schema.Struct({
  text: Schema.String,
  start: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  end: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});
const decodeSelection = Schema.decodeUnknownOption(Schema.NullOr(PageSelection));

/**
 * The link to `contents`' page that highlights what the person selected in
 * it; `null` when nothing is selected, or no directive names it alone.
 */
export const highlightLinkOf = (contents: WebContents): Effect.Effect<string | null> =>
  Effect.promise(() =>
    contents.isDestroyed()
      ? Promise.resolve(null)
      : contents
          .executeJavaScriptInIsolatedWorld(ISOLATED_WORLD.highlight, [{ code: READ_SELECTION }])
          .then(
            (read: unknown) => {
              const selection = Option.getOrNull(decodeSelection(read));
              if (selection === null || contents.isDestroyed()) return null;
              const directive = textDirectiveOf(selection.text, selection.start, selection.end);
              return directive === null ? null : highlightLink(contents.getURL(), directive);
            },
            () => null,
          ),
  );
