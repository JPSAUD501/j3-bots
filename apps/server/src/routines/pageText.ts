// SPDX-License-Identifier: AGPL-3.0-or-later
import type { DecimalMark, PageCondition, PageTarget } from "@j3-bots/contracts";

// What a page watch reads of a page (decision 0127): its visible lines, the
// part its labels find there, that part without what changes on every read,
// and whether its condition holds. Pure, so the browser's read and a plain
// one are judged alike.

/** The most characters of a part a watch keeps and compares. */
export const MAX_PART_LENGTH = 4_000;

/** What a page shows, as a watch reads it: its visible lines, and whether it asks for a password. */
export interface PageLines {
  readonly lines: ReadonlyArray<string>;
  readonly password: boolean;
}

/** Elements whose content is never shown. */
const UNSHOWN = new Set([
  "script",
  "style",
  "noscript",
  "template",
  "svg",
  "math",
  "head",
  "title",
  "iframe",
  "object",
  "canvas",
  "select",
  "textarea",
]);

/** Elements with no closing tag. */
const VOID = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

/** Elements that start and end a line of their own. */
const BLOCK = new Set([
  "address",
  "article",
  "aside",
  "blockquote",
  "body",
  "br",
  "caption",
  "dd",
  "details",
  "dialog",
  "div",
  "dl",
  "dt",
  "fieldset",
  "figcaption",
  "figure",
  "footer",
  "form",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hr",
  "li",
  "main",
  "nav",
  "ol",
  "option",
  "p",
  "pre",
  "section",
  "summary",
  "table",
  "tbody",
  "tfoot",
  "thead",
  "tr",
  "ul",
]);

/** Elements that sit in a row beside each other: a table's cells. */
const CELL = new Set(["td", "th"]);

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ensp: " ",
  emsp: " ",
  thinsp: " ",
  hellip: "…",
  mdash: "—",
  ndash: "–",
  laquo: "«",
  raquo: "»",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  bull: "•",
  middot: "·",
  copy: "©",
  reg: "®",
  trade: "™",
  deg: "°",
  euro: "€",
  pound: "£",
  yen: "¥",
  cent: "¢",
  times: "×",
  divide: "÷",
  ordf: "ª",
  ordm: "º",
};

/** `text` with its character references read. */
export const decodeEntities = (text: string): string =>
  text.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (whole, name: string) => {
    if (name.startsWith("#")) {
      const code =
        name[1] === "x" || name[1] === "X"
          ? Number.parseInt(name.slice(2), 16)
          : Number.parseInt(name.slice(1), 10);
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : whole;
    }
    return NAMED_ENTITIES[name.toLowerCase()] ?? whole;
  });

/** A start tag's attributes, by lowercase name; one with no value is the empty text. */
const attributesOf = (text: string): ReadonlyMap<string, string> => {
  const attributes = new Map<string, string>();
  for (const match of text.matchAll(
    /([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g,
  )) {
    const [, name = "", double, single, bare] = match;
    attributes.set(name.toLowerCase(), double ?? single ?? bare ?? "");
  }
  return attributes;
};

/** Whether an element's attributes hide it: `hidden`, `aria-hidden="true"`, or a style that does. */
const hides = (attributes: ReadonlyMap<string, string>): boolean => {
  if (attributes.has("hidden")) return true;
  if (attributes.get("aria-hidden")?.trim().toLowerCase() === "true") return true;
  const style = attributes.get("style")?.toLowerCase().replace(/\s+/g, "") ?? "";
  return style.includes("display:none") || style.includes("visibility:hidden");
};

/** Elements whose content is text to the tokenizer, not tags, up to their own closing tag. */
const RAW_TEXT = new Set(["script", "style", "textarea", "title"]);

/** `raw` cut into lines, each with its spaces made one and trimmed; empty ones left out. */
const linesOf = (raw: string): ReadonlyArray<string> =>
  raw
    .split("\n")
    .map((line) => line.replace(/[\s\u00a0\u202f]+/g, " ").trim())
    .filter((line) => line.length > 0);

/**
 * An HTML page's visible lines, as a browser lays its blocks out: a line per
 * block, a table's cells side by side, nothing of scripts, styles, forms'
 * values or hidden elements. Not a parser: an element left open ends with
 * the element that holds it, which is what a browser shows of it too.
 */
export const htmlLines = (html: string): PageLines => {
  const tag =
    /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<![^>]*>|<\?[^>]*>|<(\/?)([a-zA-Z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
  const lowered = html.toLowerCase();
  let out = "";
  let password = false;
  /** Open elements, each with whether it hides what it holds. */
  const open: Array<{ readonly name: string; readonly hidden: boolean }> = [];
  let hiddenDepth = 0;
  let last = 0;
  const text = (chunk: string) => {
    if (hiddenDepth === 0) out += decodeEntities(chunk.replace(/\s+/g, " "));
  };
  for (let match = tag.exec(html); match !== null; match = tag.exec(html)) {
    text(html.slice(last, match.index));
    last = tag.lastIndex;
    const [, closing, rawName, rawAttributes = ""] = match;
    if (rawName === undefined) continue;
    const name = rawName.toLowerCase();
    const breaks = BLOCK.has(name) ? "\n" : CELL.has(name) ? " " : "";
    if (closing === "/") {
      const at = open.findLastIndex((element) => element.name === name);
      if (at === -1) continue;
      for (const element of open.splice(at)) if (element.hidden) hiddenDepth--;
      out += breaks;
      continue;
    }
    const attributes = attributesOf(rawAttributes);
    if (name === "input" && attributes.get("type")?.toLowerCase() === "password") password = true;
    out += breaks;
    if (VOID.has(name) || rawAttributes.trimEnd().endsWith("/")) continue;
    const hidden = UNSHOWN.has(name) || hides(attributes);
    open.push({ name, hidden });
    if (hidden) hiddenDepth++;
    if (RAW_TEXT.has(name)) {
      const end = lowered.indexOf(`</${name}`, last);
      last = end === -1 ? html.length : end;
      tag.lastIndex = last;
    }
  }
  text(html.slice(last));
  return { lines: linesOf(out), password };
};

/** A JSON answer's lines, as its indented text, so a label can be one of its keys. */
export const jsonLines = (text: string): PageLines | undefined => {
  try {
    const value: unknown = JSON.parse(text);
    return { lines: linesOf(JSON.stringify(value, null, 2)), password: false };
  } catch {
    return undefined;
  }
};

/** A page's rendered text, as the browser gives it, in lines. */
export const renderedLines = (text: string, password: boolean): PageLines => ({
  lines: linesOf(text),
  password,
});

/** Characters that take no room: zero-width spaces and joiners, marks of direction. */
const INVISIBLE = /[­​-‏‪-‮⁠-⁤﻿]/g;

/** One character as labels and texts are compared: no case, no accent, a space for any space. */
const foldChar = (character: string): string =>
  /[\s\u00a0\u202f]/u.test(character)
    ? " "
    : character.normalize("NFD").replace(/\p{M}/gu, "").replace(INVISIBLE, "").toLowerCase();

/**
 * `text` folded, and where each of its characters ends in `text`: so a
 * label found in the folded text is found on the line as written too.
 */
const foldWithEnds = (
  text: string,
): { readonly text: string; readonly ends: ReadonlyArray<number> } => {
  let out = "";
  const ends: Array<number> = [];
  let index = 0;
  for (const character of text) {
    index += character.length;
    let piece = foldChar(character);
    if (piece === " " && (out.length === 0 || out.endsWith(" "))) piece = "";
    out += piece;
    for (let i = 0; i < piece.length; i++) ends.push(index);
  }
  return { text: out, ends };
};

/** `text` as labels and texts are compared: no case, no accents, one space. */
export const folded = (text: string): string => foldWithEnds(text).text.trim();

/** The part a watch reads, as found: the part's text, and what follows its label in it. */
export interface FoundPart {
  readonly text: string;
  readonly afterLabel: string;
}

/**
 * The part `target` names in `lines`: the line where the first of its
 * labels found appears and the `lines` after it, or every line without a
 * label; none when no label is found.
 */
export const partOf = (lines: ReadonlyArray<string>, target: PageTarget): FoundPart | undefined => {
  if (target.labels.length === 0) {
    const text = lines.join("\n").slice(0, MAX_PART_LENGTH);
    return { text, afterLabel: text };
  }
  const foldedLines = lines.map(foldWithEnds);
  for (const label of target.labels) {
    const wanted = folded(label);
    if (wanted.length === 0) continue;
    const at = foldedLines.findIndex((line) => line.text.includes(wanted));
    const line = foldedLines[at];
    if (line === undefined) continue;
    const taken = lines.slice(at, at + target.lines + 1);
    const text = taken.join("\n").slice(0, MAX_PART_LENGTH);
    const [first = "", ...rest] = taken;
    const end = line.ends[line.text.indexOf(wanted) + wanted.length - 1] ?? first.length;
    return { text, afterLabel: [first.slice(end), ...rest].join("\n") };
  }
  return undefined;
};

/** Phrases of relative time, which change on every read and are never the news. */
const RELATIVE_TIME = [
  /\b(?:\d+|a|an|one)\s+(?:second|sec|minute|min|hour|hr|day|week|month|year)s?\s+ago\b/giu,
  /\b\d+\s*(?:s|m|min|h|d)\s+ago\b/giu,
  /\b(?:just now|moments ago|a moment ago)\b/giu,
  /(?<![\p{L}\p{N}])h[aá]\s+(?:\d+|um|uma|poucos|alguns)\s+(?:segundo|minuto|hora|dia|semana|m[eê]s|mese|ano)s?(?![\p{L}\p{N}])/giu,
  /(?<![\p{L}\p{N}])(?:\d+|um|uma)\s+(?:segundo|minuto|min|hora|dia|semana|m[eê]s|mese|ano)s?\s+atr[aá]s(?![\p{L}\p{N}])/giu,
  /(?<![\p{L}\p{N}])(?:agora mesmo|agorinha|h[aá] pouco|instantes atr[aá]s)(?![\p{L}\p{N}])/giu,
  /(?<![\p{L}\p{N}])hace\s+(?:\d+|un|una|unos|unas)\s+(?:segundo|minuto|hora|d[ií]a|semana|mes|meses|año)s?(?![\p{L}\p{N}])/giu,
];

/** The pattern of a text a watch leaves out, `#` standing for a number. */
const ignoredPattern = (text: string): RegExp =>
  new RegExp(
    folded(text)
      .split("#")
      .map((piece) => piece.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("\\d(?:[\\d.,]*\\d)?"),
    "gu",
  );

/**
 * The part as it is compared between reads: folded, without invisible
 * characters, phrases of relative time or the texts `ignore` names.
 */
export const comparable = (part: string, ignore: ReadonlyArray<string>): string => {
  let text = part;
  for (const pattern of RELATIVE_TIME) text = text.replace(pattern, " ");
  let result = folded(text);
  for (const ignored of ignore) result = result.replace(ignoredPattern(ignored), " ");
  return result.replace(/ +/g, " ").trim();
};

/** The first number in `text`, read with `decimal` as its decimal mark. */
export const numberIn = (text: string, decimal: DecimalMark): number | undefined => {
  const match = /-?\d(?:[\d.,  ]*\d)?/u.exec(text);
  if (match === null) return undefined;
  const separators = decimal === "," ? /[.  ]/g : /[,  ]/g;
  let digits = match[0].replace(separators, "");
  if (decimal === ",") digits = digits.replace(",", ".");
  // A second decimal mark makes no number.
  const value = Number(digits);
  return Number.isFinite(value) ? value : undefined;
};

/** What a read of the part comes to: the part as compared, and whether the condition holds. */
export interface PartState {
  readonly part: string;
  readonly holds: boolean;
}

/** Where the part stands on one read, by the watch's condition. */
export const stateOf = (
  found: FoundPart,
  condition: PageCondition,
  ignore: ReadonlyArray<string>,
): PartState => {
  const part = comparable(found.text, ignore);
  switch (condition._tag) {
    case "changes":
      return { part, holds: false };
    case "contains":
      return { part, holds: folded(found.text).includes(folded(condition.text)) };
    case "lacks":
      return { part, holds: !folded(found.text).includes(folded(condition.text)) };
    case "above":
    case "below": {
      const value = numberIn(found.afterLabel, condition.decimal);
      return {
        part,
        holds:
          value !== undefined &&
          (condition._tag === "above" ? value > condition.value : value < condition.value),
      };
    }
  }
};

/**
 * Whether going from `before` to `now` runs the routine: a change of the
 * part for `changes`, else the condition coming to hold. Nothing runs on the
 * first read, which only sets where the watch starts from.
 */
export const fires = (
  condition: PageCondition,
  before: PartState | undefined,
  now: PartState,
): boolean => {
  if (before === undefined) return false;
  return condition._tag === "changes" ? now.part !== before.part : now.holds && !before.holds;
};

/** Whether a second read confirms what the first found: the same part, or the condition still holding. */
export const confirms = (condition: PageCondition, first: PartState, second: PartState): boolean =>
  condition._tag === "changes" ? second.part === first.part : second.holds;

/** Words of a page that stands between a reader and the page: a challenge or a captcha. */
const CHALLENGE = [
  /cf-chl|challenge-platform|cf_chl_opt/i,
  /g-recaptcha|recaptcha\/api|h-captcha|hcaptcha\.com|px-captcha|captcha-delivery|datadome/i,
  /<title>\s*(?:just a moment|attention required|access denied|are you a robot|verify you are human)/i,
];

/** Hosts a site signs a reader in at. */
const SIGN_IN_HOST = /^(?:login|signin|auth|sso|accounts|account|id)\./i;

/** Paths a site signs a reader in at. */
const SIGN_IN_PATH =
  /\/(?:login|log-in|signin|sign-in|sign_in|logon|entrar|acesso|auth|oauth|sso|session\/new|account\/login|accounts\/login)(?:[/?#.]|$)/i;

/** Whether `url` is a page a site signs a reader in at, by its host or its path. */
const signInPage = (url: string): boolean => {
  try {
    const { hostname, pathname } = new URL(url);
    return SIGN_IN_HOST.test(hostname) || SIGN_IN_PATH.test(pathname);
  } catch {
    return false;
  }
};

/** What a page that answered shows a watch in place of its part, when it is not there. */
export type MissingReason = "sign-in" | "blocked" | "missing";

/**
 * Why the part is not on a page that answered: the page asks for a sign-in
 * (`finalUrl` is a sign-in page, or it has a password field), it is a
 * challenge or a captcha, or the part is just not there.
 */
export const missingReason = (input: {
  readonly finalUrl: string;
  readonly password: boolean;
  readonly body: string;
}): MissingReason => {
  if (CHALLENGE.some((pattern) => pattern.test(input.body))) return "blocked";
  if (input.password || signInPage(input.finalUrl)) return "sign-in";
  return "missing";
};
