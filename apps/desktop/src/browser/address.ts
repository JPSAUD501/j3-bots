// SPDX-License-Identifier: AGPL-3.0-or-later
import { addressOf } from "@j3-bots/browser";
import { searchUrl } from "@j3-bots/desktop-bridge";

// What the person typed in the address bar: an address to open, or words to
// search for, as an ordinary browser reads it.

/** Hosts that need no dot to be an address: this machine's own. */
const LOOPBACK = /^(?:localhost|.+\.localhost|127(?:\.\d{1,3}){3}|\[::1\])$/i;

/** Whether the address typed in `text` says how to connect to it. */
export const typesScheme = (text: string): boolean => /^https?:\/\//i.test(text);

/** The address a tab opens for what the person gave. */
export interface GivenAddress {
  readonly url: string;
  /** Given with no scheme: a private network's, too, is asked for securely first (secureFirst.ts). */
  readonly bare: boolean;
}

/** The search for `text` with the engine whose search's address is `engine`, `%s` for the words. */
export const searchFor = (engine: string, text: string): string => searchUrl(engine, text.trim());

/**
 * The address typed in `input`, as an ordinary browser reads it: an `http:`
 * or `https:` address as typed, and a host with a dot (or this machine's)
 * with a plain `http:` added, which the browser asks for securely first
 * (secureFirst.ts): a site with no secure connection says so, and opens all
 * the same. Null for anything else, words with spaces or a single word,
 * which are searched for.
 */
export const addressTyped = (input: string): string | null => {
  const text = input.trim();
  const address = /\s/.test(text) ? undefined : addressOf(text);
  if (address === undefined) return null;
  if (typesScheme(text)) return address;
  const { hostname } = new URL(address);
  if (!hostname.includes(".") && !LOOPBACK.test(hostname)) return null;
  return URL.parse(`http://${text}`)?.href ?? address;
};

/**
 * Text pasted in the address bar, as Chrome's takes it (Read,
 * `SanitizeTextForPaste` in Chromium's `omnibox_text_util.cc` at 01f45cc8):
 * without its whitespace at either end, and with each line break, and the
 * whitespace around it, made a space when the text has spaces elsewhere, so
 * words wrapped over lines stay words, or nothing, so an address broken over
 * lines is whole again.
 */
export const pastedText = (text: string): string => {
  const parts = text.trim().split(/(\s+)/);
  const breaks = (gap: string) => /[\r\n]/.test(gap);
  const spaced = parts.some((part, at) => at % 2 === 1 && !breaks(part));
  return parts
    .map((part, at) => (at % 2 === 0 || !breaks(part) ? part : spaced ? " " : ""))
    .join("");
};

/** The address a tab opens for `input`: the address typed, or the search for it with `engine`. */
export const typedAddress = (input: string, engine: string): GivenAddress => {
  const url = addressTyped(input);
  if (url === null) return { url: searchFor(engine, input), bare: false };
  return { url, bare: !typesScheme(input.trim()) && !LOOPBACK.test(new URL(url).hostname) };
};

/**
 * A link's address as the foot of the page shows it, as Chrome's status
 * bubble formats it (`kFormatUrlOmitDefaults` with spaces unescaped, Read in
 * Chromium's `elide_url.cc` at b39e1e15): without a user name and password,
 * a plain `http:` address without its scheme, a site's bare address without
 * the slash after it, and `%20` as a space.
 */
export const linkShown = (url: string): string => {
  const parsed = URL.parse(url);
  if (parsed === null) return url;
  parsed.username = "";
  parsed.password = "";
  const bare = parsed.pathname === "/" && parsed.search === "" && parsed.hash === "";
  const whole = parsed.href;
  const text = bare && whole.endsWith("/") ? whole.slice(0, -1) : whole;
  const shown = parsed.protocol === "http:" ? text.replace(/^http:\/\//, "") : text;
  return shown.replaceAll("%20", " ");
};
