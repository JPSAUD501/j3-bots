// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserSuggestion } from "@j3-bots/desktop-bridge";

// The completion the address bar shows inline, as Chromium's does: the rest
// of the address the first suggestion stands for, after what was typed and
// selected, so typing on replaces it and Enter goes where it shows.

const SCHEME = /^https?:\/\//i;

/** An address past its scheme, its host in lower case: the form typed text is matched in. */
const pastScheme = (text: string) => {
  const rest = text.replace(SCHEME, "");
  const end = rest.search(/[/?#]/);
  return end === -1 ? rest.toLowerCase() : `${rest.slice(0, end).toLowerCase()}${rest.slice(end)}`;
};

/**
 * The ways the field may write `url` after what was typed: with its scheme
 * only when one was typed, without its `www.` unless that was typed, and
 * without the slash of a site's root, as Chromium writes them.
 */
const writings = (typed: string, url: string): ReadonlyArray<string> => {
  const parsed = URL.parse(url);
  if (parsed === null) return [];
  const scheme = SCHEME.exec(typed)?.[0];
  if (scheme !== undefined && parsed.protocol !== `${scheme.slice(0, -3).toLowerCase()}:`) {
    return [];
  }
  const page = pastScheme(parsed.href);
  const atRoot = parsed.pathname === "/" && parsed.search === "" && parsed.hash === "";
  const forms = [page, page.replace(/^www\./, "")].flatMap((form) =>
    atRoot && form.endsWith("/") ? [form.slice(0, -1), form] : [form],
  );
  return scheme === undefined ? forms : forms.map((form) => `${parsed.protocol}//${form}`);
};

/**
 * What the field shows after `typed` for the suggestion Enter takes, a
 * page's address that completes it: "" when there is none, or it adds
 * nothing to what was typed.
 */
export const completionOf = (typed: string, first: BrowserSuggestion): string => {
  if (first._tag === "search" || first._tag === "tab") return "";
  const start = pastScheme(typed);
  const typedScheme = SCHEME.exec(typed)?.[0] ?? "";
  const matched = typedScheme.toLowerCase() + start;
  const writing = writings(typed, first.url).find((form) => form.startsWith(matched));
  return writing === undefined ? "" : writing.slice(matched.length);
};

/**
 * What is left of the completion `rest`, shown after `text`, once the field
 * holds `value`: typing on what it shows keeps the rest of it, as Chromium
 * does while the suggestions for the new text are on their way; anything
 * else leaves none.
 */
export const completionKept = (text: string, rest: string, value: string): string => {
  if (!value.startsWith(text)) return "";
  const added = value.slice(text.length);
  return added !== "" && rest.toLowerCase().startsWith(added.toLowerCase())
    ? rest.slice(added.length)
    : "";
};

/**
 * What Ctrl+Enter goes to for `typed`: a single word made a `.com` site,
 * `www.` before it, as Chrome does; anything else as typed.
 */
export const asDotCom = (typed: string): string => {
  const word = typed.trim();
  return /^[\p{L}\p{N}-]+$/u.test(word) ? `www.${word}.com` : typed;
};
