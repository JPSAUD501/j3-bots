// SPDX-License-Identifier: AGPL-3.0-or-later
import { searchUrl } from "@j3-bots/desktop-bridge";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { addressTyped } from "./address.ts";

// The searches an engine suggests for what is typed in the address bar, as
// Chrome asks for them: the engine's OpenSearch suggestions, never for what
// may be private, and read as the engine's answer says them.

/** How many of an engine's suggestions the list weighs. */
const SUGGESTIONS_READ = 10;
/** The longest suggestion read: a search, not a page of text. */
const SUGGESTION_LENGTH = 256;

/** The most an engine's answer may weigh: its suggestions are a few hundred bytes. */
export const SUGGEST_BODY_LIMIT = 64 * 1024;

/** How long the address bar waits for an engine's suggestions before it does without them. */
export const SUGGEST_TIMEOUT_MS = 1500;

/**
 * Whether `text` may go to the default engine for its suggestions, as
 * Chromium's `SearchProvider::IsQueryPotentiallyPrivate` decides (Read,
 * Chromium at 01f45cc8): words go, but not an address of a scheme other than
 * `http:` or `https:`, nor one with a user name, a port, a query or a
 * fragment, nor an `https:` one with a path, which may say what the person
 * reads there. An address typed without its scheme is read as Chromium reads
 * it, `http:`. An engine the person chose by its shortcut is asked whatever
 * they type, as Chromium asks it.
 */
export const mayAsk = (text: string): boolean => {
  const shown = text.trim();
  if (shown === "") return false;
  const address = addressTyped(shown);
  if (address === null) {
    const scheme = /^([a-z][a-z\d+.-]*):/i.exec(shown)?.[1]?.toLowerCase();
    return /\s/.test(shown) || scheme === undefined || scheme === "http" || scheme === "https";
  }
  const url = new URL(address);
  if (url.username !== "" || url.password !== "" || url.port !== "") return false;
  if (url.search !== "" || url.hash !== "") return false;
  return !/^https:\/\//i.test(shown) || url.pathname === "/";
};

/** Where `template` asks for the suggestions for `text`. */
export const suggestAddress = (template: string, text: string): string =>
  searchUrl(template, text.trim());

/** The kinds of suggestion Google's answer names that are no search. */
const NOT_SEARCHES: ReadonlySet<string> = new Set(["NAVIGATION", "CALCULATOR"]);

const decodeAnswer = Schema.decodeUnknownOption(Schema.Array(Schema.Unknown));
const decodeWords = Schema.decodeUnknownOption(Schema.Array(Schema.String));
const decodeTypes = Schema.decodeUnknownOption(
  Schema.Struct({ "google:suggesttype": Schema.Array(Schema.String) }),
);

/**
 * The searches an engine's OpenSearch answer suggests, its best first:
 * `[typed, [suggestion, …], …]`. A suggestion its answer says is a page
 * or an answer (Google's `NAVIGATION` and `CALCULATOR`), not a search, is
 * left out, as is one too long to be a search. None for an answer of another
 * shape.
 */
export const suggestedIn = (answer: unknown): ReadonlyArray<string> => {
  const parts = Option.getOrNull(decodeAnswer(answer));
  if (parts === null) return [];
  const words = Option.getOrElse(decodeWords(parts[1]), () => []);
  const types = Option.match(decodeTypes(parts[4]), {
    onNone: () => [],
    onSome: (extra) => extra["google:suggesttype"],
  });
  return words
    .filter(
      (suggestion, at) =>
        suggestion.trim() !== "" &&
        suggestion.length <= SUGGESTION_LENGTH &&
        !NOT_SEARCHES.has(types[at] ?? ""),
    )
    .slice(0, SUGGESTIONS_READ);
};
